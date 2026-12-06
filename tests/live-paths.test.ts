// The paths that need real keys, run against stand-in servers: request shape, parsing, fallbacks.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ownerSender } from "@/lib/config/owner";
import { _resetTokenCache, sendRawEmail } from "@/lib/email/gmail";
import { transcribe } from "@/lib/stt";

// ---------------- Claude ----------------

const extractionJson = {
  cleaned_transcript: "This is Marcus from Northline Capital in New York. I'll send him the WorthStop deck tomorrow.",
  name_heard: "Marcus",
  company: "Northline Capital",
  role: "Partner",
  seniority: "Partner",
  building: null,
  location: "New York",
  bay_area: false,
  interests: ["mobility"],
  topics: ["EV infrastructure"],
  category: "worthstop_investor",
  my_promises: [{ text: "send you the WorthStop deck tomorrow", due_hint: "tomorrow" }],
  their_promises: [{ text: "you'll intro me to your partner who covers EV", due_hint: null }],
  next_step: { type: "call", text: "Call next week", due_hint: "next week", agreed: false },
  hook: "Loved hearing how Northline thinks about EV infrastructure — especially charging data.",
  commitments: "I'll send you the WorthStop deck tomorrow, and thanks for offering the intro to your partner who covers EV.",
  ask: "Quick call next week?",
  uncertain: [],
};

// A first draft with problems code can't fix on its own: a generic opener and "love" twice.
const needsRewrite = {
  ...extractionJson,
  hook: "It was great meeting you and hearing your thoughts.",
  commitments: "I'd love to send you the WorthStop deck tomorrow, and I'd love that intro to your partner who covers EV.",
};

const rewritten = {
  hook: "How Northline thinks about EV charging data stuck with me.",
  commitments: "I'll send you the WorthStop deck tomorrow, and thanks for offering the intro to your partner who covers EV.",
  ask: "Quick call next week?",
};

type Mode = "ok" | "reject-effort" | "slow" | "garbage-then-ok" | "needs-rewrite";
type RewriteMode = "ok" | "drops-promise" | "worse" | "slow";
let mode: Mode = "ok";
let rewriteMode: RewriteMode = "ok";
const requests: Record<string, unknown>[] = [];
let server: http.Server;

function message(text: string) {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-5-5",
    content: [{ type: "text", text }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 10 },
  };
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw || "{}");
      requests.push(body);
      const send = (status: number, obj: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json", "request-id": "req_test" });
        res.end(JSON.stringify(obj));
      };
      if (String(body.system || "").includes("A checker found problems")) {
        if (rewriteMode === "slow") return void setTimeout(() => send(200, message(JSON.stringify(rewritten))), 3000);
        if (rewriteMode === "drops-promise") return send(200, message(JSON.stringify({ ...rewritten, commitments: "" })));
        if (rewriteMode === "worse") {
          return send(200, message(JSON.stringify({ hook: "Great meeting you!", commitments: needsRewrite.commitments, ask: "Great, I'd love a quick call next week?" })));
        }
        return send(200, message(JSON.stringify(rewritten)));
      }
      if (mode === "needs-rewrite") return send(200, message(JSON.stringify(needsRewrite)));
      if (mode === "slow") return void setTimeout(() => send(200, message(JSON.stringify(extractionJson))), 3000);
      if (mode === "reject-effort" && body.output_config?.effort) {
        return send(400, { type: "error", error: { type: "invalid_request_error", message: "effort not supported" } });
      }
      if (mode === "garbage-then-ok" && requests.length === 1) return send(200, message("not json at all"));
      send(200, message(JSON.stringify(extractionJson)));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.ANTHROPIC_API_KEY = "test-key";
  process.env.CLAUDE_TIMEOUT_MS = "800";
});

afterAll(() => {
  server.close();
  delete process.env.ANTHROPIC_BASE_URL;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.CLAUDE_TIMEOUT_MS;
});

beforeEach(() => {
  requests.length = 0;
  mode = "ok";
  rewriteMode = "ok";
});

async function draft() {
  const { extractAndDraft } = await import("@/lib/ai/draft");
  return extractAndDraft({
    transcript: "This is Marcus from Northline Capital in New York. I'll send him the World Stop deck tomorrow.",
    sender: ownerSender(),
    eventName: "Claude hackathon",
    live: true,
  });
}

describe("Claude draft (stand-in API)", () => {
  it("sends Sonnet 5.5 with structured output and low effort, then assembles the email", async () => {
    const d = await draft();
    expect(requests).toHaveLength(1);
    const req = requests[0] as { model: string; output_config: { effort: string; format: { type: string } }; system: string };
    expect(req.model).toBe("claude-sonnet-5-5");
    expect(req.output_config.effort).toBe("low");
    expect(req.output_config.format.type).toBe("json_schema");
    expect(req.system).toContain("WorthStop");
    expect(d.mock).toBe(false);
    expect(d.warning).toBeUndefined();
    expect(d.tier).toBe(1);
    expect(d.extraction.category).toBe("worthstop_investor");
    expect(d.body).toContain("I'll send you the WorthStop deck tomorrow, and thanks for offering the intro to your partner who covers EV.");
    expect(d.body).toContain("Quick call next week?");
    expect(d.body).not.toMatch(/[—–]/);
    expect(d.body).not.toMatch(/What I'll do|About me:/);
    expect(d.quality).toEqual({ fixes: [], issues: [], rewritten: false });
  });

  it("rewrites with Haiku when problems are left that code can't fix", async () => {
    mode = "needs-rewrite";
    const d = await draft();
    expect(requests).toHaveLength(2);
    const second = requests[1] as { model: string; system: string; messages: { content: string }[] };
    expect(second.model).toBe("claude-haiku-5-5");
    expect(second.messages[0].content).toMatch(/generic/);
    expect(second.messages[0].content).toMatch(/"love" is used 2 times/);
    expect(d.quality?.rewritten).toBe(true);
    expect(d.quality?.issues).toEqual([]);
    expect(d.body).toContain("How Northline thinks about EV charging data stuck with me.");
  });

  it("a rewrite can't lose a promise: code puts it back", async () => {
    mode = "needs-rewrite";
    rewriteMode = "drops-promise";
    const d = await draft();
    expect(requests).toHaveLength(2);
    expect(d.body).toContain("WorthStop deck tomorrow");
    expect(d.body).toMatch(/intro me to your partner who covers EV/);
  });

  it("keeps the first draft if the rewrite comes back worse", async () => {
    mode = "needs-rewrite";
    rewriteMode = "worse";
    const d = await draft();
    expect(requests).toHaveLength(2);
    expect(d.quality?.rewritten).toBe(false);
    expect(d.body).toContain("It was great meeting you and hearing your thoughts.");
  });

  it("keeps the first draft if the rewrite is slow", async () => {
    mode = "needs-rewrite";
    rewriteMode = "slow";
    process.env.CLAUDE_REWRITE_TIMEOUT_MS = "500";
    const t0 = Date.now();
    const d = await draft();
    delete process.env.CLAUDE_REWRITE_TIMEOUT_MS;
    expect(Date.now() - t0).toBeLessThan(2500);
    expect(d.quality?.rewritten).toBe(false);
    expect(d.body).toContain("WorthStop deck tomorrow");
  });

  it("drops the effort option when the API rejects it", async () => {
    mode = "reject-effort";
    const d = await draft();
    expect(requests).toHaveLength(2);
    expect((requests[1] as { output_config: { effort?: string } }).output_config.effort).toBeUndefined();
    expect(d.warning).toBeUndefined();
  });

  it("falls back to plain JSON when structured output comes back unparseable", async () => {
    mode = "garbage-then-ok";
    const d = await draft();
    expect(requests.length).toBeGreaterThanOrEqual(2);
    expect(d.warning).toBeUndefined();
    expect(d.extraction.nameHeard).toBe("Marcus");
  });

  it("gives the template with a warning when Claude is too slow, without stacking retries", async () => {
    mode = "slow";
    const t0 = Date.now();
    const d = await draft();
    const ms = Date.now() - t0;
    expect(d.warning).toMatch(/simple template/);
    expect(d.body.startsWith("Hi {{FIRST_NAME}},")).toBe(true);
    // two tries of 800 ms plus backoff, not six
    expect(requests.length).toBeLessThanOrEqual(2);
    expect(ms).toBeLessThan(6000);
  }, 15_000);
});

describe("private card (stand-in API)", () => {
  it("uses Haiku 5.5 and clamps the priority", async () => {
    const { makePrivateCard } = await import("@/lib/ai/private");
    const saved = mode;
    mode = "ok";
    // Reuse the server: reply with a private card instead
    const orig = server.listeners("request")[0] as (req: http.IncomingMessage, res: http.ServerResponse) => void;
    server.removeAllListeners("request");
    server.on("request", (req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        requests.push(JSON.parse(raw));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify(
            message(
              JSON.stringify({
                priority: 7,
                category: "voice_ai_leader",
                reason: "Builds voice agents — exactly the AI House voice track.",
                next_action: "Intro to two clinic buyers",
                due_hint: "Wednesday",
                seniority: "Founder",
                private_summary: "Strong founder, likely advisor fit.",
                name_heard: "Priya",
              }),
            ),
          ),
        );
      });
    });
    try {
      const r = await makePrivateCard({
        transcript: "Strong fit, top priority, intro by Wednesday.",
        context: { name: "Priya", company: "Clinicall" },
        live: true,
      });
      expect((requests.at(-1) as { model: string }).model).toBe("claude-haiku-5-5");
      expect(r.card.priority).toBe(3);
      expect(r.card.reason).not.toMatch(/—/);
      expect(r.card.category).toBe("voice_ai_leader");
    } finally {
      server.removeAllListeners("request");
      server.on("request", orig);
      mode = saved;
    }
  });
});

// ---------------- Deepgram ----------------

describe("Deepgram (stubbed fetch)", () => {
  it("sends nova-3 with keyterms and a bare content type, and reads the transcript", async () => {
    process.env.DEEPGRAM_API_KEY = "dg-test";
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ results: { channels: [{ alternatives: [{ transcript: "This is Priya.", confidence: 0.98 }] }] } }), {
        status: 200,
      });
    }) as unknown as typeof fetch;
    const r = await transcribe(new ArrayBuffer(8), "audio/webm;codecs=opus", { mode: "together", live: true, keyterms: ["WorthStop", "AI House"], fetchImpl });
    expect(r.transcript).toBe("This is Priya.");
    const u = new URL(calls[0].url);
    expect(u.searchParams.get("model")).toBe("nova-3");
    expect(u.searchParams.getAll("keyterm")).toEqual(["WorthStop", "AI House"]);
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("audio/webm");
    expect(headers.Authorization).toBe("Token dg-test");
    delete process.env.DEEPGRAM_API_KEY;
  });

  it("retries without keyterms when Deepgram rejects them", async () => {
    process.env.DEEPGRAM_API_KEY = "dg-test";
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
      urls.push(url);
      if (url.includes("keyterm")) return new Response(JSON.stringify({ err_msg: "bad keyterm" }), { status: 400 });
      return new Response(JSON.stringify({ results: { channels: [{ alternatives: [{ transcript: "ok" }] }] } }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await transcribe(new ArrayBuffer(8), "audio/mp4", { mode: "together", live: true, keyterms: ["X"], fetchImpl });
    expect(r.transcript).toBe("ok");
    expect(urls).toHaveLength(2);
    expect(urls[1]).not.toContain("keyterm");
    delete process.env.DEEPGRAM_API_KEY;
  });
});

// ---------------- Gmail ----------------

describe("Gmail (stubbed fetch)", () => {
  it("refreshes the token once, then sends base64url MIME with the bearer token", async () => {
    _resetTokenCache();
    process.env.GOOGLE_CLIENT_ID = "cid";
    process.env.GOOGLE_CLIENT_SECRET = "secret";
    process.env.GMAIL_REFRESH_TOKEN = "refresh";
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.includes("oauth2")) return new Response(JSON.stringify({ access_token: "at-1", expires_in: 3600 }), { status: 200 });
      return new Response(JSON.stringify({ id: "m1", threadId: "t1" }), { status: 200 });
    }) as unknown as typeof fetch;
    const mime = "From: a@x.co\r\nTo: b@y.co\r\nSubject: Hi\r\n\r\nHello??>";
    const first = await sendRawEmail(mime, fetchImpl);
    await sendRawEmail(mime, fetchImpl);
    expect(first).toEqual({ id: "m1", threadId: "t1" });
    expect(calls.filter((c) => c.url.includes("oauth2"))).toHaveLength(1);
    const send = calls.find((c) => c.url.includes("messages/send"))!;
    expect((send.init.headers as Record<string, string>).Authorization).toBe("Bearer at-1");
    const raw = JSON.parse(String(send.init.body)).raw as string;
    expect(raw).not.toMatch(/[+/=]/);
    expect(Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")).toBe(mime);
  });

  it("explains an expired refresh token", async () => {
    _resetTokenCache();
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 })) as unknown as typeof fetch;
    await expect(sendRawEmail("x", fetchImpl)).rejects.toMatchObject({ hint: expect.stringMatching(/gmail:token/) });
  });
});
