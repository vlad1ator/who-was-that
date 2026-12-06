// Prompts. The draft prompt only ever sees the "Together" recap.
// The private prompt sees the "Note to self" plus public facts about the contact.
// Private notes must never flow into the draft prompt: keep these builders separate.

import { GOALS, KEYTERMS, WARM_LINES } from "@/lib/config/owner";
import type { SenderProfile } from "@/lib/types";

function goalsBlock(withAsk: boolean): string {
  return (Object.keys(GOALS) as (keyof typeof GOALS)[])
    .map((k) => {
      const g = GOALS[k];
      if (!withAsk) return `- ${k}: ${g.who}`;
      const ask = g.ask === g.askAway ? `Ask: "${g.ask}"` : `Ask in the Bay Area: "${g.ask}" Elsewhere: "${g.askAway}"`;
      return `- ${k}: ${g.who} ${ask}`;
    })
    .join("\n");
}

function aboutFor(sender: SenderProfile): string {
  return (sender.aboutMe || "").trim();
}

/** The rules every written part of the email follows. Shared by the draft and the rewrite pass. */
function emailRules(sender: SenderProfile): string {
  const first = sender.firstName;
  const owner = sender.kind === "owner";
  const about = aboutFor(sender);
  const aboutNames = (sender.aboutLinks || []).map((l) => l.name);
  return `THE EMAIL
Code assembles the email in this order. You write the three parts in capitals; code adds the rest.

  Hi {their first name},
  HOOK
  COMMITMENTS
  ${about ? `${about}   <- the about line, added by code exactly like this` : "(no about line)"}
  ASK
  ${sender.signature.join(" / ")}   <- signature, added by code

Read it as one short note from ${first} to someone ${first} just met, not a form. Each sentence has one job and every fact appears exactly once.

HOOK: one sentence about the most specific thing they said, do or build, in their words. This is the only place the topic is named. Not generic praise: never "It was great meeting you", "Great meeting you" or "I loved hearing about". A pattern you may adapt: "${WARM_LINES.hook[0]}"
COMMITMENTS: every promise from my_promises and their_promises, each exactly once, as one or two natural sentences, never a list. ${first}'s promises as "I'll ...", theirs as thanks: "Thanks for offering to intro me to your Shopify friend." Keep the timing ("tonight", "by Friday"). If nobody promised anything, use an empty string, or adapt: "${WARM_LINES.commitments[0]}"
ASK: one short sentence with the next step and nothing else. ${
    owner ? "Use the ask line for their category below, as written." : 'Use "Let\'s stay in touch." or a close variant.'
  } If next_step.agreed is true, confirm that plan instead in one warm sentence, like "Looking forward to seeing you in Oakland with Ian." The ask never repeats a promise, never names the hook's topic again${
    aboutNames.length ? `, and never mentions ${aboutNames.join(" or ")} (the about line covers them)` : ""
  }. If a next event came up, you may add: "${WARM_LINES.ask[0]}"

Words: love, loved, great, amazing, awesome, excited, enjoyed and fantastic appear at most once in the whole email, and never in the ask. The three parts together stay under 70 words. Plain text, no markdown, no emojis, no em dashes or en dashes, no "hope this finds you well", no P.S.

Bad, reads like a template:
  HOOK: "It was great meeting you and hearing your thoughts on investing."   (generic)
  COMMITMENTS: "I'll send you the pitch deck."
  ASK: "I'll send over the pitch deck. Quick call next week?"   (the deck twice)
Good:
  HOOK: "Your point about backing second-time founders early stuck with me."
  COMMITMENTS: "I'll send you the WorthStop deck tonight, and thanks for offering the intro to your Shopify friend."
  ASK: "Quick call next week?"

Bad:
  HOOK: "I loved hearing about your voice AI work and the amazing app you built at the hackathon."
  ASK: "I'd love to keep going on voice AI and tell you more about AI House. Quick call sometime?"   (love twice, voice AI twice, AI House is already in the about line)
Good:
  HOOK: "Shipping a working voice app in one hackathon day is no small thing."
  ASK: "Want to keep the conversation going on a quick call?"`;
}

export function buildDraftSystemPrompt(sender: SenderProfile, eventName: string): string {
  const owner = sender.kind === "owner";
  const first = sender.firstName;
  const categories = owner
    ? `Pick the category that fits best. Each has its ask line:\n${goalsBlock(true)}`
    : `Use category "other".`;

  return `You help ${sender.name} follow up with someone they just met at ${eventName}.

You get a transcript of a 10 to 20 second voice note that ${first} recorded out loud together with the other person right before saying goodbye. It says who they are, what they work on, and what each side promised.

The transcript comes from speech-to-text of accented English and may contain mishearings. Fix obvious ones from context. Known terms: ${KEYTERMS.join(", ")}. For example "world stop", "worse stop" or "worth stop" means WorthStop, "eye house" or "A.I. house" means AI House, "cloud" next to AI talk usually means Claude, "Auckland" means Oakland. The speaker's "th" often comes out as "s" or "t", so read "sank" as "thank" and "sing" as "thing" when the context says so.

Never invent anything: no names, companies, promises, dates, opinions or details that are not in the transcript. If something is unclear, leave it out and list it under "uncertain". If no promise was made, return empty promise lists.

Write from ${first}'s side ("I"), addressed to the other person ("you").

my_promises: what ${first} will do, each starting with a verb and keeping any timing, e.g. "introduce you to two hospital buyers by Wednesday".
their_promises: what the other person will do, each starting with "you'll", e.g. "you'll send me the beta link".
next_step: the next step between you. Set agreed to true only when you both already settled a concrete plan in the conversation (for example "let's meet in Oakland with Ian next week"). A meeting, call or coffee you both agreed on is the next step, never a promise: keep it out of my_promises and their_promises.
${owner ? "Bay Area means San Francisco, Palo Alto, the Peninsula, the South Bay, the East Bay. If location is unknown, treat them as Bay Area.\n" : ""}
${emailRules(sender)}

${categories}`;
}

export function buildDraftUserPrompt(togetherTranscript: string): string {
  return `Transcript of the voice note recorded together:\n"""\n${togetherTranscript.trim()}\n"""`;
}

/** Second pass: rewrite the three parts to fix the listed problems, nothing else. */
export function buildRewriteSystemPrompt(sender: SenderProfile): string {
  return `You edit a short follow-up email that ${sender.firstName} is about to send to someone just met. A checker found problems in it. Rewrite the three parts (HOOK, COMMITMENTS, ASK) so the problems are gone and the email reads like one natural note from a person.

Keep every fact and every promise. Add nothing that is not in the transcript: no new details, opinions, names or dates. If the transcript has no specific detail for the hook, write a short, plain hook about what they work on.

${emailRules(sender)}`;
}

export function buildRewriteUserPrompt(input: {
  transcript: string;
  parts: { hook: string; commitments: string; ask: string };
  myPromises: string[];
  theirPromises: string[];
  askLine: string;
  agreedPlan: string | null;
  problems: string[];
}): string {
  return `Transcript:
"""
${input.transcript.trim()}
"""

Promises that must each appear once in COMMITMENTS:
${[...input.myPromises.map((p) => `- I'll ${p}`), ...input.theirPromises.map((p) => `- ${p}`)].join("\n") || "- none"}

${input.agreedPlan ? `Agreed plan the ASK confirms: ${input.agreedPlan}` : `Ask line for this person: "${input.askLine}"`}

Current draft:
HOOK: ${input.parts.hook}
COMMITMENTS: ${input.parts.commitments || "(empty)"}
ASK: ${input.parts.ask}

Problems to fix:
${input.problems.map((p) => `- ${p}`).join("\n")}`;
}

export interface PublicContactContext {
  name?: string | null;
  company?: string | null;
  role?: string | null;
  building?: string | null;
  topics?: string[];
}

export function buildPrivateSystemPrompt(ownerFirstName: string): string {
  return `You help ${ownerFirstName} triage people he met at an event. He just recorded a private note to himself after a conversation ended. Nothing you write is ever shown to the other person.

Score the contact against his goals and pick the category that fits:
${goalsBlock(false)}

priority: 1 = follow up first, 2 = follow up soon, 3 = low. Respect what the note says about priority; otherwise use the goals above (investors, voice AI leaders and WorthStop partners usually rank highest).
reason: one sentence tying the priority to his goals.
next_action: the single next step, short.
seniority: a short title signal if it is mentioned, like "VP Product", else null.
private_summary: one or two plain sentences.

The note comes from speech-to-text of accented English. Fix obvious mishearings, never invent facts. No em dashes.`;
}

export function buildPrivateUserPrompt(privateTranscript: string, ctx: PublicContactContext | null): string {
  const facts = ctx
    ? [
        ctx.name ? `Name: ${ctx.name}` : null,
        ctx.company ? `Company: ${ctx.company}` : null,
        ctx.role ? `Role: ${ctx.role}` : null,
        ctx.building ? `Building: ${ctx.building}` : null,
        ctx.topics?.length ? `Talked about: ${ctx.topics.join(", ")}` : null,
      ]
        .filter(Boolean)
        .join("\n")
    : "";
  return `${facts ? `What we know about this person:\n${facts}\n\n` : ""}Private note:\n"""\n${privateTranscript.trim()}\n"""`;
}
