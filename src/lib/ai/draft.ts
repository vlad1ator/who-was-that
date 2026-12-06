// Together recap -> structured contact + follow-up email draft.

import { callStructured } from "@/lib/ai/claude";
import { buildDraftSystemPrompt, buildDraftUserPrompt, buildRewriteSystemPrompt, buildRewriteUserPrompt } from "@/lib/ai/prompts";
import { ExtractionOut, RewriteOut, type ExtractionOutT } from "@/lib/ai/schemas";
import { AGREED_ASK, GOALS, VISITOR_ASK } from "@/lib/config/owner";
import { MODELS } from "@/lib/env";
import { assembleEmail, sanitizeText } from "@/lib/email/assemble";
import { findIssues, fixParts, splitSentences as sentencesOf, type Issue, type QualityContext } from "@/lib/email/quality";
import { computeTier, isCategory } from "@/lib/tiers";
import type { DraftResult, Extraction, NextStepType, SenderProfile } from "@/lib/types";
import { NEXT_STEP_TYPES } from "@/lib/types";

export const MAX_TRANSCRIPT_CHARS = 2000;

function cleanList(xs: unknown, max = 6): string[] {
  if (!Array.isArray(xs)) return [];
  return xs
    .map((x) => (typeof x === "string" ? sanitizeText(x) : ""))
    .filter(Boolean)
    .slice(0, max);
}

function cleanPromises(xs: unknown): { text: string; dueHint: string | null }[] {
  if (!Array.isArray(xs)) return [];
  return xs
    .map((p) => {
      const o = (p || {}) as { text?: unknown; due_hint?: unknown };
      const text = typeof o.text === "string" ? sanitizeText(o.text) : "";
      const dueHint = typeof o.due_hint === "string" && o.due_hint.trim() ? o.due_hint.trim() : null;
      return { text, dueHint };
    })
    .filter((p) => p.text.length > 0)
    .slice(0, 4);
}

function strOrNull(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? sanitizeText(v) : null;
}

export function toExtraction(out: ExtractionOutT, fallbackTranscript: string): Extraction {
  const nsType = (NEXT_STEP_TYPES as readonly string[]).includes(out.next_step?.type)
    ? (out.next_step.type as NextStepType)
    : "none";
  return {
    cleanedTranscript: strOrNull(out.cleaned_transcript) || fallbackTranscript,
    nameHeard: strOrNull(out.name_heard),
    company: strOrNull(out.company),
    role: strOrNull(out.role),
    seniority: strOrNull(out.seniority),
    building: strOrNull(out.building),
    location: strOrNull(out.location),
    bayArea: typeof out.bay_area === "boolean" ? out.bay_area : null,
    interests: cleanList(out.interests),
    topics: cleanList(out.topics, 4),
    category: isCategory(out.category) ? out.category : "other",
    myPromises: cleanPromises(out.my_promises),
    theirPromises: cleanPromises(out.their_promises),
    nextStep: {
      type: nsType,
      text: strOrNull(out.next_step?.text),
      dueHint: strOrNull(out.next_step?.due_hint),
      agreed: out.next_step?.agreed === true && nsType !== "none",
    },
    opener: strOrNull(out.hook) || "",
    commitments: strOrNull(out.commitments) || "",
    closer: strOrNull(out.ask) || "",
    uncertain: cleanList(out.uncertain),
  };
}

export function qualityContext(e: Extraction, sender: SenderProfile): QualityContext {
  return {
    myPromises: e.myPromises,
    theirPromises: e.theirPromises,
    agreed: e.nextStep.agreed,
    defaultAsk: defaultCloser(sender, e),
    aboutNames: (sender.aboutLinks || []).map((l) => l.name),
  };
}

/**
 * Claude's parts -> the final email: agreed-plan rules, then the quality check fixes what
 * code can fix safely (see quality.ts), then code assembles the email.
 */
export function finishDraft(
  extraction: Extraction,
  sender: SenderProfile,
  eventName: string,
  mock: boolean,
  warning?: string,
  rewritten = false,
): DraftResult {
  let ext: Extraction = applyAgreedPlan({
    ...extraction,
    opener: capitalizeFirst(extraction.opener || `Good to meet you at ${eventName} today.`),
    closer: extraction.closer || defaultCloser(sender, extraction),
  });
  const ctx = qualityContext(ext, sender);
  const { parts, fixes } = fixParts({ hook: ext.opener, commitments: ext.commitments, ask: ext.closer }, ctx);
  ext = { ...ext, opener: parts.hook, commitments: parts.commitments, closer: parts.ask || ctx.defaultAsk };
  const issues = findIssues({ hook: ext.opener, commitments: ext.commitments, ask: ext.closer }, ctx);
  const tier = sender.kind === "owner" ? computeTier(ext.category, ext.bayArea) : null;
  const { subject, body } = assembleEmail(ext, sender, eventName);
  return {
    extraction: ext,
    tier,
    subject,
    body,
    mock,
    warning,
    quality: { fixes, issues: issues.map((i) => i.detail), rewritten },
  };
}

function capitalizeFirst(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Every goal's ask, plus the visitor one. Once a plan is agreed, they would offer a second meeting.
const GENERIC_ASKS: RegExp[] = [
  ...new Set([...Object.values(GOALS).flatMap((g) => [g.ask, g.askAway]), VISITOR_ASK]),
].map((a) => new RegExp(`\\s*${escapeRegExp(a)}`, "gi"));

const MEETING_PROMISE =
  /^(?:come\s+(?:and\s+)?)?(?:meet|meeting|have coffee|grab coffee|get coffee|have a coffee|catch up|hop on a call|have a call|get on a call|do a call|set up a (?:call|meeting|coffee)|see you)\b/i;

/**
 * When the conversation already agreed a plan, the email confirms it once, in the ask:
 * drop the goal's generic ask and drop the plan from the promise lists.
 */
export function applyAgreedPlan(e: Extraction): Extraction {
  if (!e.nextStep.agreed) return e;
  let closer = e.closer;
  for (const re of GENERIC_ASKS) closer = closer.replace(re, "");
  closer = closer.replace(/\s{2,}/g, " ").trim();
  if (!closer) closer = AGREED_ASK;
  const notMeeting = (p: { text: string }) => !MEETING_PROMISE.test(p.text.replace(/^(?:you'll|i'll)\s+/i, ""));
  return {
    ...e,
    closer,
    myPromises: e.myPromises.filter(notMeeting),
    theirPromises: e.theirPromises.filter(notMeeting),
  };
}

export function defaultCloser(
  sender: SenderProfile,
  e: Pick<Extraction, "category" | "bayArea"> & { nextStep?: { agreed: boolean } },
): string {
  if (e.nextStep?.agreed) return AGREED_ASK;
  if (sender.kind !== "owner") return VISITOR_ASK;
  const g = GOALS[e.category] || GOALS.other;
  return e.bayArea === false ? g.askAway : g.ask;
}

// ---------- mock mode ----------

const STOP = new Set([
  "This", "Okay", "Ok", "So", "I", "I'll", "We", "She", "He", "They", "And", "The", "A", "An", "Hi", "Hey", "Met", "Just", "Really", "Nice",
  "Um", "Uh", "Like", "Great", "Yeah", "Well", "Good", "Thanks", "Cool", "You",
  "San", "Francisco", "Palo", "Alto", "Oakland", "AI", "EV", "MCP",
]);

function guessName(t: string): string | null {
  const words = t.replace(/[^A-Za-z' ]/g, " ").split(/\s+/);
  for (const w of words) {
    if (/^[A-Z][a-z]+$/.test(w) && !STOP.has(w)) return w;
  }
  return null;
}

function splitSentences(t: string): string[] {
  return t
    .split(/(?<=[.!?])\s+|,\s+and\s+|\band\s+(?=(?:I|she|he|they)'ll\b)/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function mockExtraction(transcript: string): Extraction {
  const t = transcript.replace(/\bWorld Stop\b/gi, "WorthStop");
  const sentences = splitSentences(t);
  const mine: { text: string; dueHint: string | null }[] = [];
  const theirs: { text: string; dueHint: string | null }[] = [];
  for (const s of sentences) {
    const m = s.match(/\bI(?:'ll| will)\s+(.+?)[.!]?$/i);
    if (m) {
      mine.push({ text: m[1].replace(/\bhim\b|\bher\b|\bthem\b/gi, "you").replace(/\bhis\b|\btheir\b/gi, "your"), dueHint: dueFrom(m[1]) });
      continue;
    }
    const th = s.match(/\b(?:she|he|they)(?:'ll| will)\s+(.+?)[.!]?$/i);
    if (th) theirs.push({ text: `you'll ${th[1].replace(/\bhis\b|\bher\b|\btheir\b/gi, "your")}`, dueHint: dueFrom(th[1]) });
  }
  // "I'll send Sam the deck" is written to Sam: "I'll send you the deck".
  const name = guessName(t);
  if (name) {
    const re = new RegExp(`\\b${name}\\b`, "g");
    for (const p of mine) p.text = p.text.replace(re, "you");
  }
  const lower = t.toLowerCase();
  const category: Extraction["category"] = /invest|ventures|capital|fund/.test(lower)
    ? "worthstop_investor"
    : /charging|fleet|fuel|travel|mobility/.test(lower)
      ? "worthstop_partner"
      : /voice/.test(lower)
        ? "voice_ai_leader"
        : /head of product|product manager|vp product|hiring/.test(lower)
          ? "ai_pm_leader"
          : /hack|building|builder|engineer/.test(lower)
            ? "bay_area_builder"
            : "other";
  const building = (t.match(/\b(?:building|builds|runs|working on)\s+([^,.]+)/i) || [])[1] || null;
  const topic = building || "what you're working on";
  return {
    cleanedTranscript: t,
    nameHeard: name,
    company: (t.match(/\b(?:from|at)\s+([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+)?)/) || [])[1] || null,
    role: null,
    seniority: /head of product/i.test(t) ? "Head of Product" : null,
    building,
    location: /oakland/i.test(t) ? "Oakland" : /san jose/i.test(t) ? "San Jose" : /san francisco/i.test(t) ? "San Francisco" : null,
    bayArea: null,
    interests: [],
    topics: building ? [building] : [],
    category,
    myPromises: mine.slice(0, 3),
    theirPromises: theirs.slice(0, 3),
    nextStep: { type: category === "worthstop_investor" ? "call" : category === "worthstop_partner" ? "call" : "coffee", text: null, dueHint: null, agreed: false },
    opener: building ? `I enjoyed hearing about ${topic}.` : "Good to meet you today.",
    commitments: "",
    closer: "",
    uncertain: [],
  };
}

function dueFrom(s: string): string | null {
  const m = s.match(/\b(today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|this week|next week)\b/i);
  return m ? m[1] : null;
}

// ---------- entry point ----------

/** Problems a rewrite can fix. Repeats and missing promises are already fixed in code. */
const REWRITABLE: Issue["kind"][] = ["feeling", "generic_hook", "too_long", "echo", "repeat"];
/** Only rewrite if the first draft came back this fast, so the email still beats the handoff. */
const REWRITE_IF_UNDER_MS = 12_000;

async function rewriteParts(
  draft: DraftResult,
  sender: SenderProfile,
  transcript: string,
): Promise<{ hook: string; commitments: string; ask: string } | null> {
  const e = draft.extraction;
  const ctx = qualityContext(e, sender);
  const problems = findIssues({ hook: e.opener, commitments: e.commitments, ask: e.closer }, ctx).filter((i) =>
    REWRITABLE.includes(i.kind),
  );
  if (!problems.length) return null;
  const out = await callStructured({
    model: MODELS.rewrite,
    system: buildRewriteSystemPrompt(sender),
    user: buildRewriteUserPrompt({
      transcript: e.cleanedTranscript || transcript,
      parts: { hook: e.opener, commitments: e.commitments, ask: e.closer },
      myPromises: e.myPromises.map((p) => p.text),
      theirPromises: e.theirPromises.map((p) => p.text),
      askLine: ctx.defaultAsk,
      agreedPlan: e.nextStep.agreed ? e.nextStep.text || e.closer : null,
      problems: problems.map((p) => p.detail),
    }),
    schema: RewriteOut,
    effort: "low",
    maxTokens: 600,
    timeoutMs: Number(process.env.CLAUDE_REWRITE_TIMEOUT_MS) || 8_000,
    maxRetries: 0,
  });
  return { hook: sanitizeText(out.hook || ""), commitments: sanitizeText(out.commitments || ""), ask: sanitizeText(out.ask || "") };
}

export async function extractAndDraft(input: {
  transcript: string;
  sender: SenderProfile;
  eventName: string;
  live: boolean;
}): Promise<DraftResult> {
  const started = Date.now();
  const transcript = input.transcript.slice(0, MAX_TRANSCRIPT_CHARS);
  if (!input.live) {
    return finishDraft(mockExtraction(transcript), input.sender, input.eventName, true);
  }
  let draft: DraftResult;
  try {
    const out = await callStructured({
      model: MODELS.draft,
      system: buildDraftSystemPrompt(input.sender, input.eventName),
      user: buildDraftUserPrompt(transcript),
      schema: ExtractionOut,
      effort: (process.env.CLAUDE_DRAFT_EFFORT as "low" | "medium" | "high" | undefined) || "low",
      maxTokens: 1500,
    });
    draft = finishDraft(toExtraction(out, transcript), input.sender, input.eventName, false);
  } catch (err) {
    console.error("[draft] Claude failed, using the simple template:", err);
    const fallback = mockExtraction(transcript);
    return finishDraft(
      {
        ...fallback,
        opener: `Good to meet you at ${input.eventName} today.`,
        commitments: "",
        closer: "",
        myPromises: [],
        theirPromises: [],
      },
      input.sender,
      input.eventName,
      false,
      "Claude didn't answer in time, so this is a simple template. Edit it before sending.",
    );
  }

  // Second pass, only when the check still finds something code can't fix and there is time.
  const left = draft.quality?.issues.length ?? 0;
  if (left && Date.now() - started < REWRITE_IF_UNDER_MS && process.env.CLAUDE_REWRITE !== "0") {
    try {
      const parts = await rewriteParts(draft, input.sender, transcript);
      if (parts && parts.hook) {
        const second = finishDraft(
          { ...draft.extraction, opener: parts.hook, commitments: parts.commitments, closer: parts.ask },
          input.sender,
          input.eventName,
          false,
          undefined,
          true,
        );
        const promisesKept = !(second.quality?.issues || []).some((i) => /promise .* is missing/.test(i));
        const addedWords = sentencesOf(second.extraction.commitments).length > sentencesOf(draft.extraction.commitments).length + 2;
        if ((second.quality?.issues.length ?? 99) < left && promisesKept && !addedWords) draft = second;
      }
    } catch (err) {
      console.error("[draft] rewrite pass failed, keeping the first draft:", err);
    }
  }
  return draft;
}
