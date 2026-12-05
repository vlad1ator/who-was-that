// Prompts. The draft prompt only ever sees the "Together" recap.
// The private prompt sees the "Note to self" plus public facts about the contact.
// Private notes must never flow into the draft prompt: keep these builders separate.

import { GOALS, KEYTERMS, WARM_LINES } from "@/lib/config/owner";
import type { SenderProfile } from "@/lib/types";

function goalsBlock(): string {
  return (Object.keys(GOALS) as (keyof typeof GOALS)[])
    .map((k) => `- ${k}: ${GOALS[k].who} Closer: ${GOALS[k].closerRule}`)
    .join("\n");
}

export function buildDraftSystemPrompt(sender: SenderProfile, eventName: string): string {
  const owner = sender.kind === "owner";
  const categories = owner
    ? `Pick the category that fits best:\n${goalsBlock()}`
    : `Use category "other". Closer: one warm line about what you talked about, then "Let's stay in touch."`;

  return `You help ${sender.name} follow up with someone they just met at ${eventName}.

You get a transcript of a 10 to 20 second voice note that ${sender.firstName} recorded out loud together with the other person right before saying goodbye. It says who they are, what they work on, and what each side promised.

The transcript comes from speech-to-text of accented English and may contain mishearings. Fix obvious ones from context. Known terms: ${KEYTERMS.join(", ")}. For example "world stop" or "worth stop" means WorthStop, "eye house" or "A.I. house" means AI House, "cloud" next to AI talk usually means Claude.

Never invent anything: no names, companies, promises, dates or details that are not in the transcript. If something is unclear, leave it out and list it under "uncertain". If no promise was made, return empty promise lists.

Write from ${sender.firstName}'s side ("I"), addressed to the other person ("you").

opener: one warm, specific sentence about what you talked about, in their words. No greeting and no name.
my_promises: what ${sender.firstName} will do, each starting with a verb and keeping any timing, e.g. "introduce you to two hospital buyers by Wednesday".
their_promises: what the other person will do, each starting with "you'll", e.g. "you'll send me the beta link".
closer: one or two sentences following the closer rule for the category.
${owner ? `Bay Area means San Francisco, Palo Alto, the Peninsula, the South Bay, the East Bay. If location is unknown, treat them as Bay Area.` : ""}
Warm lines you may adapt when the conversation supports them (fill the braces from the transcript, skip a line if you cannot):
${WARM_LINES.map((l) => `- ${l}`).join("\n")}

${categories}

Style: plain text, no markdown, no emojis, no em dashes or en dashes, no "hope this finds you well", at most one exclamation mark. The opener plus closer stay under 45 words together.`;
}

export function buildDraftUserPrompt(togetherTranscript: string): string {
  return `Transcript of the voice note recorded together:\n"""\n${togetherTranscript.trim()}\n"""`;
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
${goalsBlock()}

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
