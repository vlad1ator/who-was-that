import { z } from "zod";
import { CATEGORIES, NEXT_STEP_TYPES } from "@/lib/types";

// Kept free of length and range limits: structured output schemas support a subset of JSON Schema.
// Values are checked and clamped in code after parsing.

const PromiseOut = z.object({
  text: z.string().describe("The promise as a short phrase."),
  due_hint: z.string().nullable().describe("Timing exactly as said, like 'Wednesday' or 'next week', or null."),
});

export const ExtractionOut = z.object({
  cleaned_transcript: z.string().describe("The transcript with obvious mishearings fixed. Nothing added."),
  name_heard: z.string().nullable(),
  company: z.string().nullable(),
  role: z.string().nullable(),
  seniority: z.string().nullable().describe("Short title signal, like 'Head of Product' or 'Founder', or null."),
  building: z.string().nullable().describe("What they build or work on, in their own words."),
  location: z.string().nullable(),
  bay_area: z.boolean().nullable().describe("True if they are based in the SF Bay Area, false if clearly elsewhere, null if unknown."),
  interests: z.array(z.string()),
  topics: z.array(z.string()).describe("What the two of you talked about, 1 to 4 short phrases."),
  category: z.enum(CATEGORIES),
  my_promises: z.array(PromiseOut).describe("Things the sender will do. Each starts with a verb, e.g. 'introduce you to two hospital buyers by Wednesday'."),
  their_promises: z.array(PromiseOut).describe("Things the other person will do. Each starts with \"you'll\", e.g. \"you'll send me the beta link\"."),
  next_step: z.object({
    type: z.enum(NEXT_STEP_TYPES),
    text: z.string().nullable(),
    due_hint: z.string().nullable(),
    agreed: z
      .boolean()
      .describe("True only if both people already agreed on this concrete plan in the conversation (a meeting, call or intro, usually with a place, time or person). False for a suggestion or nothing."),
  }),
  hook: z.string().describe("One specific sentence about something they said or do. No greeting, no name, no generic praise."),
  commitments: z
    .string()
    .describe("Every promise from both sides, once, as one or two natural sentences. Empty string if nobody promised anything."),
  ask: z.string().describe("One short sentence: the next step only. Never repeats a promise, the topic or the about-me line."),
  uncertain: z.array(z.string()).describe("Anything you could not make out and left out."),
});
export type ExtractionOutT = z.infer<typeof ExtractionOut>;

export const PrivateCardOut = z.object({
  priority: z.number().describe("1 = follow up first, 2 = soon, 3 = low."),
  category: z.enum(CATEGORIES),
  reason: z.string().describe("One sentence tying the priority to the owner's goals."),
  next_action: z.string().describe("The single next action, short."),
  due_hint: z.string().nullable(),
  seniority: z.string().nullable(),
  private_summary: z.string().describe("One or two sentences, private, plain."),
  name_heard: z.string().nullable(),
});
export type PrivateCardOutT = z.infer<typeof PrivateCardOut>;

/** The second pass: the same three slots, rewritten. */
export const RewriteOut = z.object({
  hook: z.string(),
  commitments: z.string(),
  ask: z.string(),
});
export type RewriteOutT = z.infer<typeof RewriteOut>;
