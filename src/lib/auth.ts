// Owner unlock: a passcode sets a signed, httpOnly cookie for 30 days.
// Owner-only routes (Gmail send, server contacts) check it. Visitors never need it.

import { createHmac, timingSafeEqual } from "node:crypto";

export const OWNER_COOKIE = "wwt_owner";
const MAX_AGE_S = 60 * 60 * 24 * 30;

function secret(): string {
  return process.env.SESSION_SECRET || `${process.env.OWNER_PASSCODE || ""}:who-was-that`;
}

function hmac(data: string): string {
  return createHmac("sha256", secret()).update(data).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function ownerConfigured(): boolean {
  return Boolean(process.env.OWNER_PASSCODE && process.env.OWNER_PASSCODE.trim());
}

export function checkPasscode(input: string): boolean {
  if (!ownerConfigured()) return false;
  return safeEqual(input.trim(), process.env.OWNER_PASSCODE!.trim());
}

export function makeOwnerToken(now = Date.now()): string {
  const exp = String(now + MAX_AGE_S * 1000);
  return `${exp}.${hmac(`owner:${exp}`)}`;
}

export function verifyOwnerToken(token: string | undefined | null, now = Date.now()): boolean {
  if (!token || !ownerConfigured()) return false;
  const [exp, sig] = token.split(".");
  if (!exp || !sig) return false;
  if (Number(exp) < now) return false;
  return safeEqual(sig, hmac(`owner:${exp}`));
}

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

export function isOwner(req: Request): boolean {
  return verifyOwnerToken(readCookie(req, OWNER_COOKIE));
}

export function ownerCookie(req: Request, token: string | null): string {
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  if (!token) return `${OWNER_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
  return `${OWNER_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE_S}${secure}`;
}

/** MCP endpoint key: "Authorization: Bearer <key>" or "X-API-Key: <key>". */
export function checkMcpKey(req: Request): boolean {
  const expected = process.env.MCP_API_KEY?.trim();
  if (!expected) return false;
  const auth = req.headers.get("authorization") || "";
  const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  const x = (req.headers.get("x-api-key") || "").trim();
  // Fallback for MCP clients that can't send custom headers: https://host/api/mcp?key=...
  // The key then sits in the URL (and in request logs), so prefer the header when the client allows it.
  let q = "";
  try {
    q = (new URL(req.url).searchParams.get("key") || "").trim();
  } catch {
    /* relative or odd URL */
  }
  return (
    (bearer !== "" && safeEqual(bearer, expected)) ||
    (x !== "" && safeEqual(x, expected)) ||
    (q !== "" && safeEqual(q, expected))
  );
}
