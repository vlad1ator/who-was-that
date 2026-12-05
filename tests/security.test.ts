import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkMcpKey, isOwner, makeOwnerToken, verifyOwnerToken } from "@/lib/auth";
import { _resetRateLimits, rateLimit } from "@/lib/ratelimit";
import { contactPatchFromBody, promisesFromBody } from "@/lib/contactInput";

describe("owner cookie", () => {
  beforeEach(() => {
    process.env.OWNER_PASSCODE = "correct-horse";
    process.env.SESSION_SECRET = "s".repeat(40);
  });
  afterEach(() => {
    delete process.env.OWNER_PASSCODE;
    delete process.env.SESSION_SECRET;
  });

  it("accepts its own token and rejects tampered or expired ones", () => {
    const now = Date.now();
    const t = makeOwnerToken(now);
    expect(verifyOwnerToken(t, now)).toBe(true);
    expect(verifyOwnerToken(t.replace(/.$/, (c) => (c === "A" ? "B" : "A")), now)).toBe(false);
    expect(verifyOwnerToken(`${now + 10_000}.${t.split(".")[1]}`, now)).toBe(false);
    expect(verifyOwnerToken(t, now + 31 * 24 * 3600 * 1000)).toBe(false);
  });

  it("reads the cookie from the request", () => {
    const t = makeOwnerToken();
    expect(isOwner(new Request("http://x/", { headers: { cookie: `a=1; wwt_owner=${t}` } }))).toBe(true);
    expect(isOwner(new Request("http://x/"))).toBe(false);
  });

  it("a token signed with another secret fails", () => {
    const t = makeOwnerToken();
    process.env.SESSION_SECRET = "t".repeat(40);
    expect(verifyOwnerToken(t)).toBe(false);
  });
});

describe("MCP key", () => {
  afterEach(() => delete process.env.MCP_API_KEY);

  it("is off without MCP_API_KEY", () => {
    expect(checkMcpKey(new Request("http://x/api/mcp", { headers: { authorization: "Bearer anything" } }))).toBe(false);
  });

  it("accepts Bearer, X-API-Key or ?key=, and nothing else", () => {
    process.env.MCP_API_KEY = "k".repeat(30);
    const k = "k".repeat(30);
    expect(checkMcpKey(new Request("http://x/api/mcp", { headers: { authorization: `Bearer ${k}` } }))).toBe(true);
    expect(checkMcpKey(new Request("http://x/api/mcp", { headers: { "x-api-key": k } }))).toBe(true);
    expect(checkMcpKey(new Request(`http://x/api/mcp?key=${k}`))).toBe(true);
    expect(checkMcpKey(new Request("http://x/api/mcp", { headers: { authorization: "Bearer wrong" } }))).toBe(false);
    expect(checkMcpKey(new Request("http://x/api/mcp"))).toBe(false);
  });
});

describe("rate limit", () => {
  it("allows the limit, then blocks until the window passes", () => {
    _resetRateLimits();
    const t0 = 1_000_000;
    expect([1, 2, 3].map(() => rateLimit("k", 3, 60_000, t0))).toEqual([true, true, true]);
    expect(rateLimit("k", 3, 60_000, t0 + 1)).toBe(false);
    expect(rateLimit("k", 3, 60_000, t0 + 60_001)).toBe(true);
  });
});

describe("input whitelisting", () => {
  it("drops unknown fields, bad enums and oversized selfies", () => {
    const patch = contactPatchFromBody({
      name: "Priya",
      category: "not-a-category",
      isAdmin: true,
      selfieThumb: "javascript:alert(1)",
      tier: 7,
    } as Record<string, unknown>);
    expect(patch.name).toBe("Priya");
    expect("isAdmin" in patch).toBe(false);
    expect(patch.category).toBeUndefined();
    expect(patch.selfieThumb).toBeNull();
    expect(patch.tier).toBeNull();
  });

  it("caps promises at 8, drops empty ones, and treats unknown owners as mine", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ owner: "me", text: `p${i}` }));
    expect(promisesFromBody(many)).toHaveLength(8);
    expect(promisesFromBody([{ owner: "them", text: "  " }])).toHaveLength(0);
    expect(promisesFromBody([{ owner: "nobody", text: "x" }])[0].owner).toBe("me");
    expect(promisesFromBody([{ owner: "them", text: "x", due: "next week" }])[0].due).toBeNull();
  });
});
