// When the conversation already settled a plan, the email confirms it once instead of
// proposing a second meeting.
import { describe, expect, it } from "vitest";
import { finishDraft } from "@/lib/ai/draft";
import { buildDraftSystemPrompt } from "@/lib/ai/prompts";
import { ownerSender } from "@/lib/config/owner";
import type { Extraction } from "@/lib/types";

const base: Extraction = {
  cleanedTranscript: "",
  nameHeard: "Franklin",
  company: null,
  role: null,
  seniority: null,
  building: null,
  location: "Oakland",
  bayArea: true,
  interests: [],
  topics: ["social media campaigns"],
  category: "bay_area_builder",
  myPromises: [],
  theirPromises: [],
  nextStep: { type: "coffee", text: null, dueHint: null, agreed: false },
  opener: "Enjoyed hearing how you run social media campaigns.",
  commitments: "",
  closer: "Coffee when we're both in SF or Palo Alto? And which hackathon next?",
  uncertain: [],
};

const owner = ownerSender();

describe("agreed next step", () => {
  // What Claude actually returned for Franklin before the fix.
  const franklin: Extraction = {
    ...base,
    opener: "enjoyed hearing how you successfully run social media campaigns.",
    myPromises: [{ text: "meet you in Oakland with my cofounder Ian to discuss how you run social media campaigns", dueHint: null }],
    nextStep: { type: "coffee", text: "Meet in Oakland with Ian", dueHint: null, agreed: true },
    closer: "Coffee when we're both in SF or Palo Alto? Looking forward to meeting in Oakland with Ian.",
  };

  it("confirms the agreed meeting once, with no second coffee offer", () => {
    const { body } = finishDraft(franklin, owner, "Claude hackathon", false);
    expect(body).not.toMatch(/Coffee when we're both/);
    expect(body).not.toMatch(/What I'll do/);
    expect(body.match(/Oakland/g)).toHaveLength(1);
    expect(body).toContain("Looking forward to meeting in Oakland with Ian.");
    expect(body).toContain("Enjoyed hearing how you successfully run social media campaigns.");
  });

  it("keeps real promises next to an agreed meeting", () => {
    const e: Extraction = {
      ...franklin,
      myPromises: [
        { text: "send you the WorthStop deck tonight", dueHint: "tonight" },
        { text: "meet you in Oakland with Ian", dueHint: null },
      ],
      theirPromises: [{ text: "you'll meet us in Oakland", dueHint: null }, { text: "you'll send your campaign examples", dueHint: null }],
    };
    const { body } = finishDraft(e, owner, "Claude hackathon", false);
    expect(body).toContain("I'll send you the WorthStop deck tonight.");
    expect(body).toContain("Thanks for offering to send your campaign examples.");
    expect(body).not.toMatch(/meet you in Oakland with Ian\./);
    expect(body.match(/Oakland/g)).toHaveLength(1);
  });

  it("drops the investor call ask too, and falls back to a short line if nothing is left", () => {
    const e: Extraction = {
      ...base,
      category: "worthstop_investor",
      nextStep: { type: "call", text: "Call Tuesday at 10", dueHint: "Tuesday", agreed: true },
      closer: "Quick call next week?",
    };
    expect(finishDraft(e, owner, "Claude hackathon", false).extraction.closer).toBe("Looking forward to it.");
  });

  it("without an agreed plan, the goal closer stays", () => {
    const { body } = finishDraft(base, owner, "Claude hackathon", false);
    expect(body).toContain("Coffee when we're both in SF or Palo Alto? And which hackathon next?");
  });

  it("the prompt tells Claude the rule", () => {
    const prompt = buildDraftSystemPrompt(owner, "Claude hackathon");
    expect(prompt).toMatch(/If next_step.agreed is true, confirm that plan instead/);
    expect(prompt).toMatch(/never a promise: keep it out of my_promises and their_promises/);
  });
});
