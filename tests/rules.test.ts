import { describe, expect, it } from "vitest";
import { ownerSender } from "@/lib/config/owner";
import { defaultCloser, extractAndDraft, mockExtraction } from "@/lib/ai/draft";
import { mockPrivateCard } from "@/lib/ai/private";
import { formatDue, resolveDueHint, startOfTodayIso } from "@/lib/dates";
import { computeTier } from "@/lib/tiers";

describe("tiers", () => {
  it("keeps investors at tier 1 anywhere", () => {
    expect(computeTier("worthstop_investor", true)).toBe(1);
    expect(computeTier("worthstop_investor", false)).toBe(1);
  });
  it("drops everyone else one tier outside the Bay Area", () => {
    expect(computeTier("voice_ai_leader", false)).toBe(2);
    expect(computeTier("worthstop_partner", false)).toBe(2);
    expect(computeTier("ai_pm_leader", false)).toBe(3);
    expect(computeTier("bay_area_builder", false)).toBe(null);
  });
  it("treats unknown location as Bay Area", () => {
    expect(computeTier("ai_pm_leader", null)).toBe(2);
    expect(computeTier("bay_area_builder", null)).toBe(3);
    expect(computeTier("other", null)).toBe(null);
  });
});

describe("closers follow the goals", () => {
  const o = ownerSender();
  it("investors get a call, partners an intro call, builders coffee plus hackathon", () => {
    expect(defaultCloser(o, { category: "worthstop_investor", bayArea: false })).toBe("Quick call next week?");
    expect(defaultCloser(o, { category: "worthstop_partner", bayArea: true })).toBe("Intro call next week?");
    expect(defaultCloser(o, { category: "bay_area_builder", bayArea: null })).toMatch(/which hackathon next/i);
    expect(defaultCloser(o, { category: "voice_ai_leader", bayArea: false })).toBe("Want to keep the conversation going on a quick call?");
    expect(defaultCloser(o, { category: "voice_ai_leader", bayArea: true })).toBe("Want to keep the conversation going over coffee in SF or Palo Alto?");
    expect(defaultCloser(o, { category: "other", bayArea: false })).toBe("Let's stay in touch.");
  });
});

describe("due dates", () => {
  // Saturday, Dec 5 2026, local time
  const now = new Date(2026, 11, 5, 15, 0);
  it.each([
    ["tomorrow", "2026-12-06"],
    ["by Wednesday", "2026-12-09"],
    ["next week", "2026-12-07"],
    ["this week", "2026-12-11"],
    ["tonight", "2026-12-05"],
    ["Saturday", "2026-12-12"],
    ["2027-01-15", "2027-01-15"],
  ])("%s -> %s", (hint, want) => {
    expect(resolveDueHint(hint, now)).toBe(want);
  });
  it("returns null for vague timing", () => {
    expect(resolveDueHint("soon", now)).toBe(null);
    expect(resolveDueHint(null, now)).toBe(null);
  });
  it("computes 'today' in the owner's timezone, not the server's", () => {
    // 7 PM in Palo Alto on Dec 5 is already Dec 6 in UTC.
    const evening = new Date("2026-12-06T03:00:00Z");
    expect(startOfTodayIso("America/Los_Angeles", evening)).toBe("2026-12-05T08:00:00.000Z");
    expect(startOfTodayIso("UTC", evening)).toBe("2026-12-06T00:00:00.000Z");
  });
  it("formats calendar dates without timezone drift", () => {
    expect(formatDue("2026-12-09")).toBe("Wed, Dec 9");
  });
});

describe("mock extraction (demo mode and template fallback)", () => {
  it("fixes WorthStop, flips pronouns, finds promises and category", () => {
    const e = mockExtraction(
      "Okay, Marcus from Foothill Ventures, he invests in mobility. I'll send him the World Stop deck tomorrow, and he'll intro me to his partner who covers EV.",
    );
    expect(e.nameHeard).toBe("Marcus");
    expect(e.category).toBe("worthstop_investor");
    expect(e.myPromises[0].text).toBe("send you the WorthStop deck tomorrow");
    expect(e.myPromises[0].dueHint).toBe("tomorrow");
    expect(e.theirPromises[0].text).toBe("you'll intro me to your partner who covers EV");
  });

  it("drafts end to end without Claude and keeps the name token for the handoff", async () => {
    const d = await extractAndDraft({
      transcript: "This is Priya, she's building voice agents for clinics. I'll introduce her to two hospital buyers by Wednesday.",
      sender: ownerSender(),
      eventName: "Claude hackathon",
      live: false,
    });
    expect(d.mock).toBe(true);
    expect(d.body.startsWith("Hi {{FIRST_NAME}},")).toBe(true);
    expect(d.tier).toBe(1);
    expect(d.body).toContain("introduce you to two hospital buyers by Wednesday");
  });

  it("scores private notes roughly without Claude", () => {
    expect(mockPrivateCard("Strong fit, top priority, intro by Wednesday").priority).toBe(1);
    expect(mockPrivateCard("Nice chat, not a fit").priority).toBe(3);
  });
});
