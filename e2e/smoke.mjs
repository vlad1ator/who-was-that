// End-to-end smoke test at iPhone 13 Pro size, with a fake microphone, in mock mode.
//
//   npm run build && npm run test:e2e
//
// Starts `next start` on a free port (or uses E2E_BASE_URL), then walks through:
// visitor capture -> handoff -> draft -> selfie -> Open in Mail -> private note -> photo on the phone -> vCard,
// owner unlock -> capture -> Gmail send (mocked) -> People -> person detail -> photo viewer
// (double-tap, pinch, pan, swipe down, X) -> search and chips -> Save to Contacts.
// Gestures go in as real touch events through the Chrome DevTools protocol.
// Screenshots go to e2e/screenshots/.
//
// Env: CHROME_PATH (optional, e.g. /usr/bin/google-chrome), E2E_BASE_URL (optional), E2E_HEADED=1.

import { spawn } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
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
  const cdp = await context.newCDPSession(page);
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

  // ---------------- touch helpers (real touch events, as on an iPhone) ----------------
  const touch = (type, pts) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map((p, i) => ({ x: p.x, y: p.y, id: p.id ?? i, radiusX: 4, radiusY: 4, force: 1 })) });
  const tap = async (x, y) => {
    await touch("touchStart", [{ x, y }]);
    await touch("touchEnd", []);
  };
  const doubleTap = async (x, y) => {
    await tap(x, y);
    await page.waitForTimeout(90);
    await tap(x, y);
    await page.waitForTimeout(350);
  };
  const drag = async (x1, y1, x2, y2, steps = 12) => {
    await touch("touchStart", [{ x: x1, y: y1 }]);
    for (let i = 1; i <= steps; i++) {
      await touch("touchMove", [{ x: x1 + ((x2 - x1) * i) / steps, y: y1 + ((y2 - y1) * i) / steps }]);
      await page.waitForTimeout(16);
    }
    await touch("touchEnd", []);
  };
  const pinch = async (cx, cy, from, to, steps = 10) => {
    await touch("touchStart", [{ x: cx - from, y: cy, id: 0 }, { x: cx + from, y: cy, id: 1 }]);
    for (let i = 1; i <= steps; i++) {
      const d = from + ((to - from) * i) / steps;
      await touch("touchMove", [{ x: cx - d, y: cy, id: 0 }, { x: cx + d, y: cy, id: 1 }]);
      await page.waitForTimeout(16);
    }
    await touch("touchEnd", []);
    await page.waitForTimeout(350);
  };
  const viewerImg = () => page.getByRole("dialog").locator("img");
  const scaleOf = async () => Number(await viewerImg().getAttribute("data-scale"));
  const pageZoom = () => page.evaluate(() => window.visualViewport?.scale ?? 1);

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

  await page.locator('input[type="file"]').setInputFiles(new URL("../public/icon-512.png", import.meta.url).pathname);
  await page.getByText("Keep the selfie on their card").waitFor({ timeout: 10_000 });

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

  const localPhoto = await page.evaluate(
    (id) =>
      new Promise((resolve) => {
        const req = indexedDB.open("wwt");
        req.onsuccess = () => {
          const get = req.result.transaction("photos").objectStore("photos").get(id);
          get.onsuccess = () => resolve(typeof get.result === "string" ? get.result.slice(0, 23) : null);
          get.onerror = () => resolve(null);
        };
        req.onerror = () => resolve(null);
      }),
    visitorPeople[0].id,
  );
  if (localPhoto !== "data:image/jpeg;base64,") throw new Error(`Full-size selfie not in IndexedDB: ${localPhoto}`);
  if (!visitorPeople[0].selfieThumb) throw new Error("Thumbnail missing on the local card");
  ok("visitor's full-size selfie stays on the phone (IndexedDB), thumbnail on the card");

  await page.goto(`${base}/people`);
  await page.getByRole("button", { name: "Open photo of Priya Raman" }).click();
  await page.getByRole("dialog").locator('img[data-full="1"]').waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: "Close photo" }).click();
  await page.getByRole("dialog").waitFor({ state: "detached", timeout: 3000 });
  await page.getByText("Priya Raman").click();
  const [visitorCard] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save to Contacts" }).click()]);
  const visitorVcf = await readFile(await visitorCard.path(), "utf8");
  if (visitorCard.suggestedFilename() !== "Priya Raman.vcf") throw new Error(`vCard name: ${visitorCard.suggestedFilename()}`);
  if (!visitorVcf.includes("FN:Priya Raman") || !visitorVcf.includes("PHOTO;ENCODING=b;TYPE=JPEG:")) throw new Error("Visitor vCard incomplete");
  ok("visitor opens the photo from People and saves the card to Contacts (built on the phone)");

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

  // ---- photo viewer ----
  await page.getByRole("button", { name: "Open photo" }).click();
  await page.getByRole("dialog", { name: "Photo with Marcus Lee" }).waitFor();
  await page.getByRole("dialog").locator('img[data-full="1"]').waitFor({ timeout: 8000 });
  if ((await page.evaluate(() => getComputedStyle(document.body).position)) !== "fixed") throw new Error("Page behind the viewer can still scroll");
  const cx = 195;
  const cy = 422;
  await doubleTap(cx, cy);
  if ((await scaleOf()) < 2) throw new Error(`Double-tap should zoom in, scale ${await scaleOf()}`);
  const before = await viewerImg().evaluate((el) => el.style.transform);
  await drag(cx, cy, cx + 90, cy + 60);
  await page.waitForTimeout(350);
  const after = await viewerImg().evaluate((el) => el.style.transform);
  if (before === after) throw new Error("Drag should pan the zoomed photo");
  if (!(await page.getByRole("dialog").count())) throw new Error("Panning a zoomed photo closed the viewer");
  await doubleTap(cx, cy);
  if ((await scaleOf()) !== 1) throw new Error(`Second double-tap should zoom out, scale ${await scaleOf()}`);
  await pinch(cx, cy, 40, 140);
  const pinched = await scaleOf();
  if (pinched < 1.8) throw new Error(`Pinch should zoom in, scale ${pinched}`);
  if ((await pageZoom()) !== 1) throw new Error("The page zoomed with the photo");
  await shot("11b-photo-zoomed");
  await pinch(cx, cy, 140, 30);
  if ((await scaleOf()) !== 1) throw new Error(`Pinching in should settle back at 1x, scale ${await scaleOf()}`);
  await drag(cx, 300, cx, 620, 10);
  await page.getByRole("dialog").waitFor({ state: "detached", timeout: 3000 });
  if ((await page.evaluate(() => getComputedStyle(document.body).position)) === "fixed") throw new Error("Page still locked after closing");
  ok("photo viewer: full-size photo, double-tap, pan, pinch (page stays 1x), swipe down closes");

  await page.getByRole("button", { name: "Open photo" }).click();
  await page.getByRole("dialog").waitFor();
  await drag(cx, 500, cx, 440, 6); // a small nudge snaps back
  await page.waitForTimeout(350);
  if (!(await page.getByRole("dialog").count())) throw new Error("A small drag should not close the viewer");
  await page.getByRole("button", { name: "Close photo" }).click();
  await page.getByRole("dialog").waitFor({ state: "detached", timeout: 3000 });
  ok("small drag snaps back, X closes");

  const vcardHref = await page.getByRole("link", { name: "Save to Contacts" }).getAttribute("href");
  const vcardRes = await page.request.get(`${base}${vcardHref}`);
  const vcf = await vcardRes.text();
  if (!vcardRes.headers()["content-type"]?.includes("text/vcard")) throw new Error("vCard content type");
  if (!vcf.includes("FN:Marcus Lee") || !vcf.includes("EMAIL;TYPE=INTERNET:marcus@example.com") || !vcf.includes("PHOTO;ENCODING=b;TYPE=JPEG:")) {
    throw new Error(`Owner vCard incomplete:\n${vcf.slice(0, 300)}`);
  }
  ok("Save to Contacts gives a vCard with email and photo");

  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Name").fill("Marcus Leigh");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Marcus Leigh").first().waitFor();
  await page.reload();
  await page.getByText("Marcus Leigh").first().waitFor({ timeout: 10_000 });
  ok("name can be corrected on the person card and it sticks");

  // ---- People: search, chips, photo from the list ----
  await page.goto(`${base}/people`);
  const search = page.getByLabel("Search people");
  await search.fill("northline");
  await page.getByText("Ethan Brooks").waitFor();
  if (await page.getByText("Maya Goldberg").count()) throw new Error("Search by company should hide Maya");
  await search.fill("claude hackathon voice");
  await page.getByText("Maya Goldberg").waitFor();
  if (await page.getByText("Ethan Brooks").count()) throw new Error("Search by event and topic should hide Ethan");
  await page.getByRole("button", { name: "Clear search" }).click();
  await page.getByRole("button", { name: "I owe" }).click();
  await page.getByRole("button", { name: "This event" }).click();
  await page.getByText(/of \d+ · Claude hackathon/).waitFor();
  if (await page.getByText("Sam Chen").count()) throw new Error("I owe should hide people I owe nothing");
  await page.getByText("Maya Goldberg").waitFor();
  await shot("10b-people-filtered");
  await page.getByRole("button", { name: "All", exact: true }).click();
  await page.getByText("Sam Chen").waitFor();
  await page.getByRole("button", { name: "Open photo of Marcus Leigh" }).click();
  await page.getByRole("dialog").locator('img[data-full="1"]').waitFor({ timeout: 5000 });
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached", timeout: 3000 });
  ok("People: search by company, event and topic; I owe + this event chips; photo opens from the list");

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
