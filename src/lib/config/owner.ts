// The owner's profile, goals and tone. Edit this file to change how emails read.
// Nothing here is secret. The sending address comes from the OWNER_FROM_EMAIL env var
// so it never sits in the public repo.

import type { Category, NamedLink, SenderProfile, Tier } from "@/lib/types";

export const OWNER = {
  name: process.env.OWNER_NAME || "Vlad Kuznetsov",
  firstName: process.env.OWNER_FIRST_NAME || "Vlad",
  aboutMe:
    process.env.OWNER_ABOUT ||
    "I run AI House, a founder community in Palo Alto and San Francisco, and I'm a co-founder of WorthStop.",
  signature: [
    process.env.OWNER_NAME || "Vlad Kuznetsov",
    process.env.OWNER_LINKEDIN || "linkedin.com/in/vladkuznetsov",
    process.env.OWNER_CALENDLY || "calendly.com/vladiator",
  ],
  fromEmail: process.env.OWNER_FROM_EMAIL || "",
} as const;

/**
 * Names in the about-me line that become links: real links in the HTML email,
 * "Name (domain)" in the plain text.
 */
export const ABOUT_LINKS: NamedLink[] = [
  { name: "AI House", url: "https://theaihouse.ai" },
  { name: "WorthStop", url: "https://getworthstop.com" },
];

export const DEFAULT_EVENT_NAME = process.env.DEFAULT_EVENT_NAME || "Claude hackathon";

export function ownerSender(): SenderProfile {
  return {
    kind: "owner",
    name: OWNER.name,
    firstName: OWNER.firstName,
    aboutMe: OWNER.aboutMe,
    aboutLinks: ABOUT_LINKS.map((l) => ({ ...l })),
    signature: [...OWNER.signature],
  };
}

/**
 * Goal categories, in the order the prompt lists them.
 * ask / askAway: the closing line for people in / outside the Bay Area. Deliberately topic-free:
 * the opener already names the topic, and the ask's only job is the next step.
 */
export const GOALS: Record<Category, { label: string; who: string; baseTier: Tier; ask: string; askAway: string }> = {
  worthstop_investor: {
    label: "WorthStop investor",
    who: "Invests or might invest in WorthStop: angels, VCs, scouts. Any location.",
    baseTier: 1,
    ask: "Quick call next week?",
    askAway: "Quick call next week?",
  },
  voice_ai_leader: {
    label: "Voice AI leader",
    who: "Builds or leads voice AI products or companies: founders, executives, senior engineers in voice AI.",
    baseTier: 1,
    ask: "Want to keep the conversation going over coffee in SF or Palo Alto?",
    askAway: "Want to keep the conversation going on a quick call?",
  },
  worthstop_partner: {
    label: "WorthStop partner",
    who: "Fleets, EV charging, fuel, travel or mobility businesses that could partner with WorthStop.",
    baseTier: 1,
    ask: "Intro call next week?",
    askAway: "Intro call next week?",
  },
  ai_pm_leader: {
    label: "AI PM leader",
    who: "Product leaders in AI: heads of product, VPs, directors, hiring managers.",
    baseTier: 2,
    ask: "Want to keep the conversation going over coffee in SF or Palo Alto?",
    askAway: "Want to keep the conversation going on a quick call?",
  },
  bay_area_builder: {
    label: "Bay Area AI builder",
    who: "People building AI products in the Bay Area: founders, engineers, hackers.",
    baseTier: 3,
    ask: "Coffee when we're both in SF or Palo Alto? And which hackathon next?",
    askAway: "Let's stay in touch.",
  },
  other: {
    label: "Other",
    who: "Everyone else.",
    baseTier: null,
    ask: "Coffee when we're both in SF or Palo Alto?",
    askAway: "Let's stay in touch.",
  },
};

/** The ask for visitors and for anyone without a better one. */
export const VISITOR_ASK = "Let's stay in touch.";
/** The ask when the plan was already agreed and Claude's confirmation got lost. */
export const AGREED_ASK = "Looking forward to it.";

/**
 * Optional lines Claude may adapt, each tied to one slot of the email.
 * hook: a specific opener. commitments: only when nobody promised anything.
 * ask: only when a next event came up in the conversation.
 */
export const WARM_LINES = {
  hook: ["Your point about {detail} stuck with me."],
  commitments: ["Send me anything good you're reading on it, and I'll do the same."],
  ask: ["If you're at {next event}, let's find each other."],
};

/** Terms speech-to-text often mishears in Vlad's voice notes. Passed to Deepgram and to Claude. */
export const KEYTERMS = [
  "AI House",
  "WorthStop",
  "Claude",
  "Anthropic",
  "Palo Alto",
  "San Francisco",
  "MCP",
  "voice AI",
  "LLM",
  "agent",
  "hackathon",
  "Deepgram",
  "Supabase",
  "Vercel",
  "EV charging",
  "fleet",
  "seed round",
  "pre-seed",
  "product manager",
  "Calendly",
  "Oakland",
  "Shopify",
  "angel investor",
  "Ian",
];

/**
 * Your dictionary: words speech-to-text keeps getting wrong in your accent, fixed in code
 * before Claude or anyone sees the transcript. Add a line when you spot a new one.
 * Each pattern matches whole words, any letter case.
 */
export const CORRECTIONS: [RegExp, string][] = [
  // "th" heard as "s" or "t", plus spacing variants
  [/\b(?:worse|worst|worth|world|wars|war|wort|worse-|worth-)\s*-?\s*(?:stop|stops|top)\b/gi, "WorthStop"],
  [/\bworthstop\b/gi, "WorthStop"],
  [/\b(?:eye|a\.?\s?i\.?|ay|ai)\s+(?:house|hose|haus|horse)\b/gi, "AI House"],
  [/\b(?:an|en|in)\s*(?:thropic|tropic|sropic|srophic|trophic)\b/gi, "Anthropic"],
  [/\b(?:ansropic|enthropic|entropic|antropic|anthropics)\b/gi, "Anthropic"],
  [/\bauckland\b/gi, "Oakland"],
  [/\b(?:pallo|polo|palo|pala)\s+(?:alto|auto|alta)\b/gi, "Palo Alto"],
  [/\bshop\s*(?:if\s*(?:i|y)|a\s*fly|ify|fy)\b/gi, "Shopify"],
  [/\bclawed\b/gi, "Claude"],
];

/** Applies CORRECTIONS to a transcript. */
export function correctTranscript(text: string): string {
  let out = text;
  for (const [re, fix] of CORRECTIONS) out = out.replace(re, fix);
  return out;
}
