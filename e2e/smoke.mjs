// End-to-end smoke test at iPhone 13 Pro size, with a fake microphone, in mock mode.
//
//   npm run build && npm run test:e2e
//
// Starts `next start` on a free port (or uses E2E_BASE_URL), then walks through:
// visitor capture -> handoff -> draft -> Open in Mail -> private note,
// owner unlock -> capture -> Gmail send (mocked) -> People -> person detail.
// Screenshots go to e2e/screenshots/.
//
// Env: CHROME_PATH (optional, e.g. /usr/bin/google-chrome), E2E_BASE_URL (optional), E2E_HEADED=1.

import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import net from "node:net";
import { chromium } from "playwright";

const PASSCODE = "e2e-passcode";
const SHOTS = new URL("./screenshots/", import.meta.url);

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

async function waitForServer(url, ms = 30_000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const res = await fetch(`${url}/api/status`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Server did not start at ${url}`);
}

let server = null;
let base = process.env.E2E_BASE_URL;
if (!base) {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  // Run next directly (not through npx) in its own process group, so cleanup can stop it.
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(port), "-H", "127.0.0.1"], {
    detached: true,
    env: {
      ...process.env,
      MOCK_MODE: "1",
      OWNER_PASSCODE: PASSCODE,
      SESSION_SECRET: "e2e-session-secret-e2e-session-secret",
      MCP_API_KEY: "e2e-mcp-key",
      OWNER_FROM_EMAIL: "owner@example.com",
      SUPABASE_URL: "",
      SUPABASE_SERVICE_ROLE_KEY: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (d) => process.env.E2E_VERBOSE && process.stdout.write(d));
  server.stderr.on("data", (d) => process.stderr.write(d));
}

const results = [];
function ok(name) {
  results.push(["PASS", name]);
  console.log(`  ✓ ${name}`);
}

let browser;
try {
  await waitForServer(base);
  await mkdir(SHOTS, { recursive: true });

  browser = await chromium.launch({
    headless: !process.env.E2E_HEADED,
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    permissions: ["microphone", "geolocation"],
    geolocation: { latitude: 37.4419, longitude: -122.143 },
  });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on("pageerror", (e) => consoleErrors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
  const shot = (name) => page.screenshot({ path: new URL(`${name}.png`, SHOTS).pathname });

  const record = async (seconds = 2.5) => {
    await page.getByRole("button", { name: "Start recording" }).click();
    await page.getByText(/s \/ 20s/).waitFor({ timeout: 5000 });
    await page.waitForTimeout(seconds * 1000);
    // The button pulses with the voice level, so skip Playwright's "stable" check.
    await page.getByRole("button", { name: "Stop recording" }).click({ force: true });
  };

  // ---------------- visitor ----------------
  console.log("Visitor flow");
  await page.goto(base);
  await page.getByText("Who Was That").first().waitFor();
  await page.getByPlaceholder("Your name").fill("Alex Rivera");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Start recording" }).waitFor();
  await shot("01-home-visitor");
  ok("home loads, visitor name saved");

  await record();
  await page.getByText("Got it. Now hand over the phone.").waitFor({ timeout: 10_000 });
  await shot("02-next");
  ok("recording stops and moves to handoff prompt");

  await page.getByRole("button", { name: "Hand over the phone" }).click();
  await page.getByPlaceholder("First and last name").fill("Priya Raman");
  await page.getByPlaceholder("name@example.com").fill("priya@example.com");
  await shot("03-handoff");
  await page.getByRole("button", { name: "Done, hand it back" }).click();
  await page.getByLabel("Email").waitFor({ timeout: 20_000 });
  const body = await page.getByLabel("Email").inputValue();
  if (!body.startsWith("Hi Priya,")) throw new Error(`Draft should greet Priya, got: ${body.slice(0, 80)}`);
  if (!body.includes("Alex Rivera")) throw new Error("Visitor signature missing from draft");
  if (/—/.test(body)) throw new Error("Draft contains an em dash");
  const subject = await page.getByLabel("Subject").inputValue();
  if (!subject.startsWith("Priya + Alex")) throw new Error(`Unexpected subject: ${subject}`);
  await shot("04-review-visitor");
  ok("draft fills with her name, visitor signature, no em dashes");

  await page.getByRole("button", { name: "Open in Mail" }).click();
  await page.getByText("Opened in Mail").waitFor({ timeout: 5000 });
  await page.waitForTimeout(600); // let the checkmark animation finish
  await shot("05-sent-visitor");
  ok("visitor sends through Mail (mailto)");

  await page.getByRole("button", { name: "Add a note to self" }).click();
  await page.getByRole("tab", { name: "Note to self", selected: true }).waitFor();
  await page.getByText("Type instead").click();
  await page.getByRole("textbox").fill("Strong fit, top priority. Intro her to two hospital buyers by Wednesday.");
  await page.getByRole("button", { name: "Use this" }).click();
  await page.getByText(/Saved to .*card/).waitFor({ timeout: 15_000 });
  await shot("06-private-visitor");
  ok("private note scored and saved to the last contact");

  const visitorPeople = await page.evaluate(() => JSON.parse(localStorage.getItem("wwt:contacts") || "[]"));
  if (visitorPeople.length !== 1) throw new Error(`Expected 1 local contact, got ${visitorPeople.length}`);
  if (!visitorPeople[0].privateNote) throw new Error("Private note not saved locally");
  ok("visitor contact lives only in localStorage");

  // ---------------- owner ----------------
  console.log("Owner flow");
  await page.goto(`${base}/settings`);
  await page.getByPlaceholder("Passcode").fill("wrong");
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.getByText("Wrong passcode.").waitFor();
  await page.getByPlaceholder("Passcode").fill(PASSCODE);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.getByText("Unlocked as").waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: "Show full screen for the table" }).click();
  await page.getByRole("dialog", { name: "QR code" }).locator("svg").waitFor();
  await shot("07b-qr");
  await page.getByRole("dialog", { name: "QR code" }).click();
  ok("QR code for visitors shows full screen");
  await shot("07-settings-owner");
  ok("owner unlocks with passcode");

  await page.goto(base);
  await page.getByRole("button", { name: "Start recording" }).waitFor();
  await record(2);
  await page.getByText("Got it. Now hand over the phone.").waitFor({ timeout: 10_000 });
  await page.getByRole("button", { name: "Hand over the phone" }).click();
  await page.getByPlaceholder("First and last name").fill("Marcus Lee");
  await page.getByPlaceholder("name@example.com").fill("marcus@example.com");
  await page.getByRole("button", { name: "Done, hand it back" }).click();
  await page.getByLabel("Email").waitFor({ timeout: 20_000 });
  const ownerBody = await page.getByLabel("Email").inputValue();
  if (!ownerBody.startsWith("Hi Marcus,")) throw new Error(`Owner draft greeting wrong: ${ownerBody.slice(0, 60)}`);
  if (!ownerBody.includes("calendly.com/vladiator")) throw new Error("Owner signature missing");
  if (!ownerBody.includes("AI House")) throw new Error("About me missing");
  await shot("08-review-owner");
  ok("owner draft has signature and about-me");

  await page.getByRole("button", { name: "Re-record" }).click();
  await record(1.5);
  await page.getByLabel("Email").waitFor({ timeout: 20_000 });
  if (!(await page.getByText("Marcus Lee <marcus@example.com>").count())) throw new Error("Re-record lost the typed name and email");
  ok("re-record keeps the typed name and email and returns to review");

  await page.getByRole("button", { name: "Take a selfie together" }).waitFor();
  await page.locator('input[type="file"]').setInputFiles(new URL("../public/icon-512.png", import.meta.url).pathname);
  await page.getByText("Attach the selfie").waitFor({ timeout: 10_000 });
  await shot("08b-review-selfie");
  ok("selfie can be taken from the review screen");

  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByText("Sent to Marcus Lee").waitFor({ timeout: 15_000 });
  await page.getByText(/demo mode, nothing was really sent/).waitFor();
  await page.waitForTimeout(600);
  await shot("09-sent-owner");
  ok("owner send goes through the (mock) Gmail route");

  await page.goto(`${base}/people`);
  await page.getByText("Marcus Lee").waitFor({ timeout: 10_000 });
  await page.getByText("Maya Goldberg").waitFor();
  await shot("10-people");
  ok("People list shows the new contact and the seeded demo people");

  await page.getByText("Marcus Lee").click();
  await page.getByText("Follow-up email").waitFor({ timeout: 10_000 });
  await shot("11-person");
  ok("person detail opens");

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Name").fill("Marcus Leigh");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Marcus Leigh").first().waitFor();
  await page.reload();
  await page.getByText("Marcus Leigh").first().waitFor({ timeout: 10_000 });
  ok("name can be corrected on the person card and it sticks");

  // Direct API checks: visitors can't read the owner's contacts or send mail.
  const anon = await fetch(`${base}/api/contacts`);
  if (anon.status !== 401) throw new Error(`/api/contacts should be 401 without the cookie, got ${anon.status}`);
  const anonSend = await fetch(`${base}/api/send`, { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } });
  if (anonSend.status !== 401) throw new Error(`/api/send should be 401 without the cookie, got ${anonSend.status}`);
  ok("owner endpoints refuse visitors");

  // The wrong-passcode attempt above logs one expected 401.
  let expected401 = 1;
  const relevant = consoleErrors.filter((e) => {
    if (/status of 401/.test(e) && expected401 > 0) {
      expected401--;
      return false;
    }
    return !/favicon|mailto|ERR_ABORTED|net::ERR_UNKNOWN_URL_SCHEME/i.test(e);
  });
  if (relevant.length) {
    console.log("Console errors:\n" + relevant.join("\n"));
    throw new Error(`${relevant.length} console error(s)`);
  }
  ok("no console errors");

  console.log(`\nAll ${results.length} checks passed. Screenshots in e2e/screenshots/`);
} catch (err) {
  console.error("\nE2E FAILED:", err.message);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  if (server?.pid) {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
  process.exit(process.exitCode ?? 0);
}
