// Email quality: one job per sentence, every fact once.
//
// The email has three written slots:
//   hook        the specific thing they said or do. Owns the topic.
//   commitments the promises, as natural sentences. Owns every promise.
//   ask         the next step and nothing else. Owns an agreed plan.
// plus the fixed about-me sentence, which owns the about-me names (AI House, WorthStop).
//
// fixParts() removes repetition that code can remove safely (a closing sentence that repeats
// a promise, the topic, a feeling word or an about-me name) and makes sure every promise is
// mentioned. findIssues() reports what is left, so Claude can rewrite it (see draft.ts).

export interface EmailParts {
  hook: string;
  commitments: string;
  ask: string;
}

export interface QualityContext {
  myPromises: { text: string }[];
  theirPromises: { text: string }[];
  /** The next step was already agreed in the conversation; the ask confirms it. */
  agreed: boolean;
  /** Topic-free ask to fall back on when every sentence of the ask had to go. */
  defaultAsk: string;
  /** Names the about-me sentence already covers. */
  aboutNames: string[];
}

export type IssueKind = "repeat" | "echo" | "feeling" | "about_in_ask" | "missing_promise" | "generic_hook" | "too_long";

export interface Issue {
  kind: IssueKind;
  detail: string;
}

// ---------- words ----------

const STOP = new Set(
  (
    "a an the and or but so to of in on at for with from by about over into up out as is are was were be been being am " +
    "i i'll ill i'd id i'm im i've ive me my mine we we'll well we're our us you you'll youll you'd youd you're your yours " +
    "he she they them their his her him it its it's this that these those there here then than too also just really very " +
    "quite much more most some any all each every both will would can could should may might must do does did done have has " +
    "had get got let lets let's not no yes if when what which who how why where while again still even ever only own same " +
    "other another today tonight tomorrow week weeks next soon later sometime time day days thanks thank"
  ).split(/\s+/),
);

const KEEP_SHORT = new Set(["ai", "ev", "vc", "ux", "ui", "ml", "pm"]);

const SYNONYMS: Record<string, string> = {
  introduc: "intro",
  introduction: "intro",
  introduct: "intro",
  deck: "deck",
  slid: "deck",
  presentation: "deck",
  pitch: "pitch",
};

// Shared between sentences without making them repetitive.
const GENERIC = new Set(
  (
    "meet meeting met talk talking chat hear heard work working thing things idea ideas conversation keep going go " +
    "call coffee quick intro touch stay look forward forward see send sent share point stuck catch good nice " +
    "build built building make made want like love lov great amaz awesom excit enjoy fantastic glad happy wonderful " +
    "hackathon event"
  )
    .split(/\s+/)
    .map(stem),
);

function stem(raw: string): string {
  let s = raw.toLowerCase().replace(/[’']s$/, "").replace(/[’']/g, "");
  for (const suf of ["ing", "ed", "es", "s"]) {
    if (s.length - suf.length >= 3 && s.endsWith(suf) && !(suf === "s" && s.endsWith("ss"))) {
      s = s.slice(0, -suf.length);
      break;
    }
  }
  if (s.length > 3 && s.endsWith("e")) s = s.slice(0, -1);
  return SYNONYMS[s] ?? s;
}

export function contentWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const tok of text.match(/[A-Za-z0-9][A-Za-z0-9'’-]*/g) || []) {
    const lower = tok.toLowerCase();
    if (STOP.has(lower) || STOP.has(lower.replace(/[’']/g, ""))) continue;
    for (const part of lower.split("-")) {
      if (!part) continue;
      const s = stem(part);
      if (s.length < 3 && !KEEP_SHORT.has(s)) continue;
      out.add(s);
    }
  }
  return out;
}

function shared(a: Set<string>, b: Set<string>): string[] {
  return [...a].filter((w) => b.has(w));
}

/** Two sentences that say the same thing: most of the shorter one's words are in the other. */
export function isDuplicate(a: string, b: string): boolean {
  const wa = contentWords(a);
  const wb = contentWords(b);
  const n = shared(wa, wb).length;
  const min = Math.min(wa.size, wb.size);
  return min > 0 && n >= 2 && n / min >= 0.6;
}

/** Distinctive words two sentences share, like "voice" in a hook and an ask, as written in a. */
export function echoWords(a: string, b: string): string[] {
  const echo = new Set(shared(contentWords(a), contentWords(b)).filter((w) => !GENERIC.has(w) && (w.length >= 4 || w === "ev")));
  const words: string[] = [];
  for (const tok of a.match(/[A-Za-z0-9][A-Za-z0-9'’-]*/g) || []) {
    if (echo.has(stem(tok)) && !words.includes(tok)) words.push(tok);
  }
  return words;
}

const FEELINGS: [string, RegExp][] = [
  ["love", /\blov(?:e|ed|ely|ing)\b/gi],
  ["great", /\bgreat\b/gi],
  ["amazing", /\bamaz(?:ing|ed)\b/gi],
  ["awesome", /\bawesome\b/gi],
  ["excited", /\bexcit(?:ed|ing)\b/gi],
  ["enjoyed", /\benjoy(?:ed|ing)?\b/gi],
  ["fantastic", /\bfantastic\b/gi],
  ["glad", /\bglad\b/gi],
  ["happy", /\bhappy\b/gi],
  ["wonderful", /\bwonderful\b/gi],
  ["incredible", /\bincredibl[ey]\b/gi],
];

export function feelingWords(text: string): string[] {
  const out: string[] = [];
  for (const [name, re] of FEELINGS) {
    const n = (text.match(re) || []).length;
    for (let i = 0; i < n; i++) out.push(name);
  }
  return out;
}

export function splitSentences(text: string): string[] {
  return (text || "")
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?])\s+(?=[A-Z"“(])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function mentions(sentence: string, name: string): boolean {
  return new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(sentence);
}

const GENERIC_HOOK =
  /^(?:it was |it's been |so )?(?:really |so |very )?(?:great|nice|good|lovely|a pleasure|fun)(?: to)? (?:meet|meeting|talk|talking|chat|chatting|connect|connecting)\b|^(?:i )?(?:really )?(?:loved|enjoyed) (?:meeting|talking|chatting)\b/i;

const MEETING_SENTENCE =
  /^(?:(?:i|we)(?:'ll| will)\s+)?(?:come\s+(?:and\s+)?|come\s+to\s+)?(?:meet|meeting|see you|grab coffee|get coffee|have coffee|catch up|hop on a call|have a call|get on a call)\b/i;

/** Words in the three written slots. */
export function slotWords(p: EmailParts): number {
  return `${p.hook} ${p.commitments} ${p.ask}`.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;
}

// ---------- commitments as prose ----------

function lowerStart(s: string): string {
  if (s.length < 2) return s.toLowerCase();
  if (/^(?:I|AI|EV|VC)\b/.test(s)) return s;
  if (s[0] === s[0].toUpperCase() && s[1] === s[1].toLowerCase()) return s[0].toLowerCase() + s.slice(1);
  return s;
}

function bare(s: string): string {
  return s.trim().replace(/[\s.;,!]+$/g, "");
}

function listJoin(xs: string[]): string {
  if (xs.length <= 1) return xs[0] || "";
  if (xs.length === 2) return `${xs[0]} and ${xs[1]}`;
  return `${xs.slice(0, -1).join(", ")}, and ${xs[xs.length - 1]}`;
}

/** "I'll send you the deck tonight. Thanks for offering to intro me to your Shopify friend." */
export function buildCommitments(mine: { text: string }[], theirs: { text: string }[]): string {
  const out: string[] = [];
  const m = mine.map((p) => bare(lowerStart(p.text)).replace(/^(?:i'll|i will)\s+/i, "")).filter(Boolean);
  if (m.length) out.push(`I'll ${listJoin(m)}.`);
  const t = theirs
    .map((p) => bare(p.text).replace(/^(?:you'll|you will|you'd|you would)\s+/i, ""))
    .map(lowerStart)
    .filter(Boolean);
  if (t.length) out.push(`Thanks for offering to ${listJoin(t)}.`);
  return out.join(" ");
}

function covered(promise: string, text: string): boolean {
  const pw = contentWords(promise.replace(/^(?:you'll|you will|i'll|i will)\s+/i, ""));
  if (pw.size === 0) return true;
  const tw = contentWords(text);
  const n = shared(pw, tw).length;
  // Paraphrase is fine ("a consumer app expert from Shopify" -> "your Shopify friend").
  return n >= 2 || n / pw.size >= 0.5;
}

// ---------- fix and check ----------

export function fixParts(input: EmailParts, ctx: QualityContext): { parts: EmailParts; fixes: string[] } {
  const fixes: string[] = [];
  const hook = (input.hook || "").trim();
  let com = splitSentences(input.commitments);
  let ask = splitSentences(input.ask);
  const promises = [...ctx.myPromises, ...ctx.theirPromises].map((p) => p.text);

  // 1. An agreed plan lives in the ask: drop commitment sentences that restate the meeting.
  if (ctx.agreed && ask.length) {
    com = com.filter((c) => {
      const restates = MEETING_SENTENCE.test(c) || ask.some((a) => isDuplicate(c, a));
      if (restates) fixes.push(`dropped the agreed plan from the promises: "${c}"`);
      return !restates;
    });
  }

  // 2. Commitments: no sentence twice, nothing the hook already said.
  const keptCom: string[] = [];
  for (const c of com) {
    if (isDuplicate(c, hook) || keptCom.some((k) => isDuplicate(c, k))) {
      fixes.push(`dropped a repeated promise sentence: "${c}"`);
      continue;
    }
    keptCom.push(c);
  }
  com = keptCom;

  // 3. Every promise mentioned once.
  const mineMissing = ctx.myPromises.filter((p) => !covered(p.text, com.join(" ")));
  const theirsMissing = ctx.theirPromises.filter((p) => !covered(p.text, com.join(" ")));
  if (mineMissing.length || theirsMissing.length) {
    const add = buildCommitments(mineMissing, theirsMissing);
    if (add) {
      com.push(...splitSentences(add));
      fixes.push(`added missing promises: "${add}"`);
    }
  }

  // 4. The ask: only the next step. Drop sentences that repeat anything said above.
  const above = [hook, ...com];
  const aboveFeelings = new Set(feelingWords(above.join(" ")));
  const keptAsk: string[] = [];
  for (const a of ask) {
    const isPlan = ctx.agreed && !promises.some((p) => isDuplicate(a, p));
    const reasons: string[] = [];
    if (!isPlan && (above.some((s) => isDuplicate(a, s)) || promises.some((p) => isDuplicate(a, p)))) reasons.push("repeats a promise");
    if (!isPlan && echoWords(a, hook).length) reasons.push(`repeats the topic (${echoWords(a, hook).join(", ")})`);
    if (ctx.aboutNames.some((n) => mentions(a, n))) reasons.push("repeats the about-me line");
    if (feelingWords(a).some((f) => aboveFeelings.has(f))) reasons.push(`repeats "${feelingWords(a).find((f) => aboveFeelings.has(f))}"`);
    if (reasons.length) {
      fixes.push(`dropped from the ask (${reasons.join("; ")}): "${a}"`);
      continue;
    }
    keptAsk.push(a);
  }
  if (!keptAsk.length && ask.length) {
    keptAsk.push(ctx.defaultAsk);
    fixes.push(`used the goal's ask: "${ctx.defaultAsk}"`);
  }
  ask = keptAsk;

  return { parts: { hook, commitments: com.join(" "), ask: ask.join(" ") }, fixes };
}

export function findIssues(p: EmailParts, ctx: QualityContext): Issue[] {
  const issues: Issue[] = [];
  const all = [p.hook, ...splitSentences(p.commitments), ...splitSentences(p.ask)].filter(Boolean);
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      if (isDuplicate(all[i], all[j])) issues.push({ kind: "repeat", detail: `"${all[i]}" and "${all[j]}" say the same thing` });
    }
  }
  if (!ctx.agreed) {
    const echo = echoWords(p.ask, p.hook);
    if (echo.length) issues.push({ kind: "echo", detail: `the closing line repeats the opener's topic (${echo.join(", ")})` });
  }
  const counts = new Map<string, number>();
  for (const f of feelingWords(all.join(" "))) counts.set(f, (counts.get(f) || 0) + 1);
  for (const [f, n] of counts) if (n > 1) issues.push({ kind: "feeling", detail: `"${f}" is used ${n} times` });
  for (const n of ctx.aboutNames) {
    if (mentions(p.ask, n)) issues.push({ kind: "about_in_ask", detail: `the closing line mentions ${n}, which the about-me line already covers` });
  }
  for (const pr of [...ctx.myPromises, ...ctx.theirPromises]) {
    if (!covered(pr.text, p.commitments)) issues.push({ kind: "missing_promise", detail: `the promise "${pr.text}" is missing` });
  }
  if (GENERIC_HOOK.test(p.hook.trim())) {
    issues.push({ kind: "generic_hook", detail: `the opener "${p.hook}" is generic; use a specific detail they said` });
  }
  if (slotWords(p) > 80) issues.push({ kind: "too_long", detail: `${slotWords(p)} words; keep the three parts under 70` });
  return issues;
}
