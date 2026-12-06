// Every fact once, one job per sentence. The two patterns below come from real emails
// (names changed): a promise repeated in the closing line, and an echo of the opener's
// topic and feeling words in the closing line.
import { describe, expect, it } from "vitest";
import { finishDraft } from "@/lib/ai/draft";
import { ownerSender } from "@/lib/config/owner";
import { buildCommitments, contentWords, findIssues, fixParts, isDuplicate, type QualityContext } from "@/lib/email/quality";
import type { Extraction } from "@/lib/types";

const owner = ownerSender();
const ctx = (over: Partial<QualityContext> = {}): QualityContext => ({
  myPromises: [],
  theirPromises: [],
  agreed: false,
  defaultAsk: "Quick call next week?",
  aboutNames: ["AI House", "WorthStop"],
  ...over,
});

const base: Extraction = {
  cleanedTranscript: "",
  nameHeard: "Jordan",
  company: null,
  role: null,
  seniority: null,
  building: null,
  location: null,
  bayArea: null,
  interests: [],
  topics: [],
  category: "worthstop_investor",
  myPromises: [],
  theirPromises: [],
  nextStep: { type: "call", text: null, dueHint: null, agreed: false },
  opener: "",
  commitments: "",
  closer: "",
  uncertain: [],
};

describe("real pattern 1: the promise repeated in the closing line", () => {
  const e: Extraction = {
    ...base,
    myPromises: [{ text: "send you the pitch deck", dueHint: null }],
    opener: "It was great meeting you and hearing your thoughts on investing.",
    commitments: "I'll send you the pitch deck.",
    closer: "I'll send over the pitch deck. Quick call next week?",
  };

  it("the deck appears once and the ask is only the next step", () => {
    const d = finishDraft(e, owner, "Claude hackathon", false);
    expect(d.body.match(/deck/g)).toHaveLength(1);
    expect(d.extraction.closer).toBe("Quick call next week?");
    expect(d.quality?.fixes.join(" ")).toMatch(/repeats a promise/);
  });

  it("flags the generic opener for a rewrite", () => {
    const d = finishDraft(e, owner, "Claude hackathon", false);
    expect(d.quality?.issues.join(" ")).toMatch(/generic/);
  });
});

describe("real pattern 2: the topic and 'love' echoed in the closing line", () => {
  const e: Extraction = {
    ...base,
    category: "voice_ai_leader",
    bayArea: false,
    opener: "I loved hearing about your voice AI work and the amazing app you just built at the hackathon.",
    closer: "I'd love to keep going on voice AI and tell you more about AI House. Quick call sometime?",
  };

  it("drops the echoing sentence and keeps the real ask", () => {
    const d = finishDraft(e, owner, "Claude hackathon", false);
    expect(d.extraction.closer).toBe("Quick call sometime?");
    expect(d.body.match(/\blov(e|ed)\b/gi)).toHaveLength(1);
    expect(d.body.match(/voice AI/g)).toHaveLength(1);
    // AI House only in the about line
    expect(d.body.match(/AI House/g)).toHaveLength(1);
    expect(d.quality?.issues).toEqual([]);
  });

  it("falls back to the goal's ask when nothing of the ask survives", () => {
    const d = finishDraft({ ...e, closer: "I'd love to keep going on voice AI." }, owner, "Claude hackathon", false);
    expect(d.extraction.closer).toBe("Want to keep the conversation going on a quick call?");
  });
});

describe("a good email is left alone", () => {
  it("no fixes, no issues", () => {
    const e: Extraction = {
      ...base,
      myPromises: [{ text: "send you the WorthStop deck tonight", dueHint: "tonight" }],
      theirPromises: [{ text: "you'll intro me to a consumer app expert from Shopify", dueHint: null }],
      opener: "Your point about backing second-time founders early stuck with me.",
      commitments: "I'll send you the WorthStop deck tonight, and thanks for offering the intro to your Shopify friend.",
      closer: "Quick call next week?",
    };
    const d = finishDraft(e, owner, "Claude hackathon", false);
    expect(d.quality).toEqual({ fixes: [], issues: [], rewritten: false });
    expect(d.extraction.commitments).toBe(e.commitments);
  });

  it("an ask that only references the deck in passing is fine when it isn't a restatement", () => {
    const r = fixParts(
      { hook: "Your take on fleet fuel costs was sharp.", commitments: "I'll send you our one-pager on Monday.", ask: "Intro call next week?" },
      ctx({ myPromises: [{ text: "send you our one-pager on Monday" }], defaultAsk: "Intro call next week?" }),
    );
    expect(r.fixes).toEqual([]);
  });
});

describe("promises", () => {
  it("adds a promise Claude left out of the commitments", () => {
    const r = fixParts(
      { hook: "Your demo was sharp.", commitments: "I'll send you the deck.", ask: "Quick call next week?" },
      ctx({ myPromises: [{ text: "send you the deck" }], theirPromises: [{ text: "you'll send me your data room checklist" }] }),
    );
    expect(r.parts.commitments).toBe("I'll send you the deck. Thanks for offering to send me your data room checklist.");
  });

  it("drops a commitment sentence that says the same thing twice", () => {
    const r = fixParts(
      { hook: "Your demo was sharp.", commitments: "I'll send you the deck tonight. I'll send over the deck.", ask: "Quick call next week?" },
      ctx({ myPromises: [{ text: "send you the deck tonight" }] }),
    );
    expect(r.parts.commitments).toBe("I'll send you the deck tonight.");
  });

  it("writes promises as one natural sentence each side", () => {
    expect(
      buildCommitments(
        [{ text: "Send you the deck tonight." }, { text: "intro you to Priya by Friday" }],
        [{ text: "you'll send me the beta link" }],
      ),
    ).toBe("I'll send you the deck tonight and intro you to Priya by Friday. Thanks for offering to send me the beta link.");
  });
});

describe("agreed plan", () => {
  it("the ask owns the plan: a commitment sentence restating the meeting goes", () => {
    const r = fixParts(
      {
        hook: "How you run social campaigns on a tiny budget stuck with me.",
        commitments: "I'll come meet you in Oakland with my co-founder Ian. Thanks for offering to send two campaign examples.",
        ask: "Looking forward to seeing you in Oakland with Ian.",
      },
      ctx({ agreed: true, theirPromises: [{ text: "you'll send two campaign examples" }] }),
    );
    expect(r.parts.commitments).toBe("Thanks for offering to send two campaign examples.");
    expect(r.parts.ask).toBe("Looking forward to seeing you in Oakland with Ian.");
  });
});

describe("detectors", () => {
  it("sees through small wording changes", () => {
    expect(isDuplicate("I'll send you the pitch deck tonight.", "I'll send over the pitch deck.")).toBe(true);
    expect(isDuplicate("I'll introduce you to Priya.", "Happy to make the intro to Priya.")).toBe(true);
    expect(isDuplicate("Your demo was sharp.", "Quick call next week?")).toBe(false);
    expect([...contentWords("I'll send over the decks")]).toEqual(["send", "deck"]);
  });

  it("reports repeated feeling words and long emails", () => {
    const issues = findIssues(
      {
        hook: "I loved your demo.",
        commitments: "I'd love to send you the deck, and I'd be excited to hear what you think after you've read it through carefully with your partners this week.",
        ask: "Quick call next week to go through everything in detail with your partners and mine?",
      },
      ctx({ myPromises: [{ text: "send you the deck" }] }),
    ).map((i) => i.kind);
    expect(issues).toContain("feeling");
  });
});
