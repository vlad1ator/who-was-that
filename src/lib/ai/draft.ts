// Together recap -> structured contact + follow-up email draft.

import { callStructured } from "@/lib/ai/claude";
import { buildDraftSystemPrompt, buildDraftUserPrompt } from "@/lib/ai/prompts";
import { ExtractionOut, type ExtractionOutT } from "@/lib/ai/schemas";
import { MODELS } from "@/lib/env";
import { assembleEmail, sanitizeText } from "@/lib/email/assemble";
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
    opener: strOrNull(out.opener) || "",
    closer: strOrNull(out.closer) || "",
    uncertain: cleanList(out.uncertain),
  };
}

export function finishDraft(
  extraction: Extraction,
  sender: SenderProfile,
  eventName: string,
  mock: boolean,
  warning?: string,
): DraftResult {
  const ext: Extraction = applyAgreedPlan({
    ...extraction,
    opener: capitalizeFirst(extraction.opener || `Great meeting you at ${eventName} today.`),
    closer: extraction.closer || defaultCloser(sender, extraction),
  });
  const tier = sender.kind === "owner" ? computeTier(ext.category, ext.bayArea) : null;
  const { subject, body } = assembleEmail(ext, sender, eventName);
  return { extraction: ext, tier, subject, body, mock, warning };
}

function capitalizeFirst(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

// The generic asks from the goal table. Once a plan is agreed, they would offer a second meeting.
const GENERIC_ASKS = [
  /\s*Coffee when we're both in SF or Palo Alto\?/gi,
  /\s*(?:And )?[Ww]hich hackathon next\?/g,
  /\s*Quick call next week\?/gi,
  /\s*Intro call next week\?/gi,
  /\s*Let's stay in touch\./gi,
];

const MEETING_PROMISE = /^(?:meet|meeting|have coffee|grab coffee|get coffee|have a coffee|catch up|hop on a call|have a call|get on a call|do a call|set up a (?:call|meeting|coffee)|see you)\b/i;

/**
 * When the conversation already agreed a plan, the email confirms it once, in the closer:
 * drop the goal table's generic ask and drop the plan from the promise lists.
 */
export function applyAgreedPlan(e: Extraction): Extraction {
  if (!e.nextStep.agreed) return e;
  let closer = e.closer;
  for (const re of GENERIC_ASKS) closer = closer.replace(re, "");
  closer = closer.replace(/\s{2,}/g, " ").trim();
  if (!closer) closer = "Looking forward to it.";
  const notMeeting = (p: { text: string }) => !MEETING_PROMISE.test(p.text.replace(/^you'll\s+/i, ""));
  return {
    ...e,
    closer,
    myPromises: e.myPromises.filter(notMeeting),
    theirPromises: e.theirPromises.filter(notMeeting),
  };
}

export function defaultCloser(sender: SenderProfile, e: Pick<Extraction, "category" | "bayArea">): string {
  if (sender.kind !== "owner") return "Let's stay in touch.";
  if (e.category === "worthstop_investor") return "Quick call next week?";
  if (e.category === "worthstop_partner") return "Intro call next week?";
  if (e.bayArea === false) return "Let's stay in touch.";
  if (e.category === "bay_area_builder") return "Coffee when we're both in SF or Palo Alto? And which hackathon next?";
  return "Coffee when we're both in SF or Palo Alto?";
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
    nameHeard: guessName(t),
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
    opener: building ? `Great talking about ${topic} today.` : "Great meeting you today.",
    closer: "",
    uncertain: [],
  };
}

function dueFrom(s: string): string | null {
  const m = s.match(/\b(today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|this week|next week)\b/i);
  return m ? m[1] : null;
}

// ---------- entry point ----------

export async function extractAndDraft(input: {
  transcript: string;
  sender: SenderProfile;
  eventName: string;
  live: boolean;
}): Promise<DraftResult> {
  const transcript = input.transcript.slice(0, MAX_TRANSCRIPT_CHARS);
  if (!input.live) {
    return finishDraft(mockExtraction(transcript), input.sender, input.eventName, true);
  }
  try {
    const out = await callStructured({
      model: MODELS.draft,
      system: buildDraftSystemPrompt(input.sender, input.eventName),
      user: buildDraftUserPrompt(transcript),
      schema: ExtractionOut,
      effort: (process.env.CLAUDE_DRAFT_EFFORT as "low" | "medium" | "high" | undefined) || "low",
      maxTokens: 1500,
    });
    return finishDraft(toExtraction(out, transcript), input.sender, input.eventName, false);
  } catch (err) {
    console.error("[draft] Claude failed, using the simple template:", err);
    const fallback = mockExtraction(transcript);
    return finishDraft(
      { ...fallback, opener: `Great meeting you at ${input.eventName} today.`, myPromises: [], theirPromises: [] },
      input.sender,
      input.eventName,
      false,
      "Claude didn't answer in time, so this is a simple template. Edit it before sending.",
    );
  }
}
