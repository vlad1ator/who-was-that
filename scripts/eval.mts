// Runs tricky transcripts through the real draft prompt and checks the result.
//   ANTHROPIC_API_KEY=... npm run eval            (live Claude, about 10 calls)
//   npm run eval -- --mock                        (no key: checks the harness and the mock extractor)
//   npm run eval -- --show                        (also print every draft)
// Reads .env.local if present.

import { existsSync, readFileSync } from "node:fs";

for (const f of [".env.local", ".env"]) {
  if (!existsSync(f)) continue;
  for (const line of readFileSync(f, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith("#") && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const mock = process.argv.includes("--mock") || !process.env.ANTHROPIC_API_KEY;
const show = process.argv.includes("--show");
const { extractAndDraft } = await import("../src/lib/ai/draft");
const { ownerSender } = await import("../src/lib/config/owner");
const { fillName, firstNameOf } = await import("../src/lib/email/assemble");
const { slotWords } = await import("../src/lib/email/quality");

interface Expect {
  category?: string[];
  tier?: number | null;
  name?: string | null;
  minMine?: number;
  minTheirs?: number;
  maxMine?: number;
  maxTheirs?: number;
  closerHas?: string[];
  bodyHas?: string[];
  bodyNot?: string[];
  /** Words that may appear at most this many times in the written parts. */
  maxCount?: Record<string, number>;
  closerNot?: string[];
}
const cases = JSON.parse(readFileSync("evals/cases.json", "utf8")) as { id: string; transcript: string; expect: Expect }[];

console.log(mock ? "Mode: mock (heuristic extractor, no Claude)\n" : `Mode: live Claude (${process.env.CLAUDE_DRAFT_MODEL || "claude-sonnet-5-5"})\n`);
let failedChecks = 0;
let total = 0;
const times: number[] = [];

for (const c of cases) {
  const t0 = Date.now();
  const d = await extractAndDraft({ transcript: c.transcript, sender: ownerSender(), eventName: "Claude hackathon", live: !mock });
  const ms = Date.now() - t0;
  times.push(ms);
  const e = d.extraction;
  const body = fillName(d.body, firstNameOf(e.nameHeard));
  const low = body.toLowerCase();
  const checks: [string, boolean][] = [];
  const x = c.expect;
  if (x.category) checks.push([`category ${e.category} in [${x.category}]`, x.category.includes(e.category)]);
  if (x.tier !== undefined) checks.push([`tier ${d.tier} = ${x.tier}`, d.tier === x.tier]);
  if (x.name !== undefined)
    checks.push([`name ${e.nameHeard} = ${x.name}`, x.name === null ? !e.nameHeard : (e.nameHeard || "").toLowerCase().startsWith(x.name.toLowerCase())]);
  if (x.minMine !== undefined) checks.push([`my promises ${e.myPromises.length} >= ${x.minMine}`, e.myPromises.length >= x.minMine]);
  if (x.minTheirs !== undefined) checks.push([`their promises ${e.theirPromises.length} >= ${x.minTheirs}`, e.theirPromises.length >= x.minTheirs]);
  if (x.maxMine !== undefined) checks.push([`my promises ${e.myPromises.length} <= ${x.maxMine}`, e.myPromises.length <= x.maxMine]);
  if (x.maxTheirs !== undefined) checks.push([`their promises ${e.theirPromises.length} <= ${x.maxTheirs}`, e.theirPromises.length <= x.maxTheirs]);
  for (const h of x.closerHas || []) checks.push([`closer has "${h}"`, (e.closer || "").toLowerCase().includes(h)]);
  for (const h of x.bodyHas || []) checks.push([`body has "${h}"`, h.split("|").some((alt) => low.includes(alt.toLowerCase()))]);
  for (const h of x.bodyNot || []) checks.push([`body lacks "${h.trim()}"`, !low.includes(h.toLowerCase())]);
  const written = `${e.opener} ${e.commitments} ${e.closer}`.toLowerCase();
  for (const [w, max] of Object.entries(x.maxCount || {})) {
    const n = (written.match(new RegExp(`\\b${w.toLowerCase()}\\b`, "g")) || []).length;
    checks.push([`"${w}" ${n}x <= ${max}`, n <= max]);
  }
  for (const w of x.closerNot || []) checks.push([`ask lacks "${w}"`, !(e.closer || "").toLowerCase().includes(w.toLowerCase())]);
  checks.push(["no em or en dashes", !/[—–]/.test(body)]);
  checks.push(["no P.S.", !/\bP\.?S\./.test(body)]);
  const words = slotWords({ hook: e.opener, commitments: e.commitments, ask: e.closer });
  checks.push([`hook + commitments + ask ${words} words <= 70`, words <= 70]);
  checks.push(["no form labels", !/What I'll do:|What you mentioned:|About me:/.test(body)]);
  for (const issue of d.quality?.issues || []) checks.push([`quality: ${issue}`, false]);
  if (d.quality?.rewritten) console.log(`    (rewritten by the second pass; code fixes: ${d.quality.fixes.length})`);
  if (d.warning) checks.push([`no fallback warning (${d.warning})`, false]);

  const bad = checks.filter(([, ok]) => !ok);
  failedChecks += bad.length;
  total += checks.length;
  console.log(`${bad.length ? "✗" : "✓"} ${c.id} (${(ms / 1000).toFixed(1)} s)${bad.length ? "" : ""}`);
  for (const [label, ok] of checks) if (!ok) console.log(`    ✗ ${label}`);
  if (show || (bad.length && !mock)) console.log("\n" + d.subject.replace("{{FIRST_NAME}}", firstNameOf(e.nameHeard) || "") + "\n" + body.split("\n").map((l) => "    " + l).join("\n") + "\n");
}

const sorted = [...times].sort((a, b) => a - b);
console.log(`\n${total - failedChecks}/${total} checks passed. Median ${(sorted[Math.floor(sorted.length / 2)] / 1000).toFixed(1)} s, slowest ${(sorted[sorted.length - 1] / 1000).toFixed(1)} s.`);
if (mock) console.log("Mock mode is a rough heuristic: failures here are expected. Run with ANTHROPIC_API_KEY for the real check.");
process.exitCode = !mock && failedChecks ? 1 : 0;
