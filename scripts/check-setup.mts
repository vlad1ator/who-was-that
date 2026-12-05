// Checks your keys from your own computer, before or after deploying.
//   1. Put your values in .env.local (see .env.example)
//   2. npm run check:setup
// The same check runs on the deployed server from Settings > "Check my setup".

import { readFileSync, existsSync } from "node:fs";

function loadEnvFile(path: string) {
  if (!existsSync(path)) return false;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith("#")) continue;
    const value = m[2].replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
    if (!(m[1] in process.env) || process.env[m[1]] === "") process.env[m[1]] = value;
  }
  return true;
}

const loaded = [".env.local", ".env"].filter((f) => loadEnvFile(f));
console.log(loaded.length ? `Loaded ${loaded.join(", ")}` : "No .env.local found; using the shell environment.");

const { runSelfTest } = await import("../src/lib/selftest");
const { results, mockForced } = await runSelfTest();
if (mockForced) console.log("Note: MOCK_MODE is on, so the app will ignore these keys.\n");

let failed = 0;
for (const r of results) {
  const mark = r.ok ? "✓" : r.skipped ? "·" : "✗";
  if (!r.ok && !r.skipped) failed++;
  console.log(`${mark} ${r.service}: ${r.detail}`);
  if (!r.ok && r.hint) console.log(`    ${r.hint}`);
}
console.log(failed ? `\n${failed} problem(s) to fix.` : "\nNo errors. Anything marked · is optional or still in demo mode.");
process.exitCode = failed ? 1 : 0;
