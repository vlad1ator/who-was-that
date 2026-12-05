// Renders src/app/icon.svg to the PNG icons iPhone and the web manifest need.
// Usage: node scripts/make-icons.mjs   (uses Playwright's Chromium, or CHROME_PATH)
import { chromium } from "playwright";
import { readFile, writeFile } from "node:fs/promises";

const svg = await readFile(new URL("../src/app/icon.svg", import.meta.url), "utf8");
const targets = [
  ["src/app/apple-icon.png", 180],
  ["public/icon-192.png", 192],
  ["public/icon-512.png", 512],
];

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const page = await browser.newPage();
for (const [out, size] of targets) {
  await page.setViewportSize({ width: size, height: size });
  // iOS rounds the corners itself, so the apple icon gets a full square.
  const body = out.includes("apple") ? svg.replace('rx="112"', 'rx="0"') : svg;
  await page.setContent(
    `<html><body style="margin:0;background:transparent">${body.replace("<svg ", `<svg width="${size}" height="${size}" `)}</body></html>`,
  );
  const png = await page.screenshot({ omitBackground: !out.includes("apple"), clip: { x: 0, y: 0, width: size, height: size } });
  await writeFile(new URL(`../${out}`, import.meta.url), png);
  console.log("wrote", out);
}
await browser.close();
