// Private notes ("Note to self") must never reach the email prompt or the email.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const captured: { system: string; user: string }[] = [];

vi.mock("@/lib/ai/claude", () => ({
  callStructured: vi.fn(async (input: { system: string; user: string }) => {
    captured.push({ system: input.system, user: input.user });
    return {
      cleaned_transcript: "This is Priya, building voice agents for clinics.",
      name_heard: "Priya",
      company: null,
      role: null,
      seniority: null,
      building: "voice agents for clinics",
      location: null,
      bay_area: null,
      interests: [],
      topics: ["voice agents for clinics"],
      category: "voice_ai_leader",
      my_promises: [{ text: "send you the deck", due_hint: null }],
      their_promises: [],
      next_step: { type: "coffee", text: null, due_hint: null, agreed: false },
      hook: "Your point about why clinics buy voice tools slowly stuck with me.",
      commitments: "I'll send you the deck.",
      ask: "Want to keep the conversation going over coffee in SF or Palo Alto?",
      uncertain: [],
    };
  }),
}));

const SECRET = "SECRET-PRIVATE-NOTE-not-a-fit-skip";

describe("privacy: the email side never sees the private note", () => {
  beforeEach(() => {
    captured.length = 0;
    process.env.ANTHROPIC_API_KEY = "test-key";
    delete process.env.MOCK_MODE;
  });
  afterEach(() => {
    delete process.env.ANTHROPIC_API_KEY;
  });

  it("the draft route ignores any private fields sent alongside the transcript", async () => {
    const { POST } = await import("@/app/api/draft/route");
    const req = new Request("http://localhost/api/draft", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.9.9.9" },
      body: JSON.stringify({
        transcript: "This is Priya, building voice agents for clinics. I'll send her the deck.",
        visitor: { name: "Alex Rivera" },
        privateNote: SECRET,
        private: SECRET,
        note: SECRET,
        context: { privateSummary: SECRET },
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(captured.length).toBeGreaterThanOrEqual(1);
    for (const c of captured) expect(c.system + c.user).not.toContain(SECRET);
    expect(JSON.stringify(data)).not.toContain(SECRET);
    expect(data.mock).toBe(false);
  });

  it("the draft code path never references private fields", () => {
    for (const f of ["src/app/api/draft/route.ts", "src/lib/ai/draft.ts"]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/privateNote|privateSummary|buildPrivate|private-card/);
    }
    const prompts = readFileSync("src/lib/ai/prompts.ts", "utf8");
    const draftBuilders = prompts.slice(0, prompts.indexOf("export interface PublicContactContext"));
    expect(draftBuilders).not.toMatch(/private/i.test(draftBuilders) ? /privateTranscript|privateNote/ : /$^/);
  });
});
