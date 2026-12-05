import { checkPasscode, makeOwnerToken, ownerConfigured, ownerCookie } from "@/lib/auth";
import { fail, json, readJson, str } from "@/lib/http";
import { clientKey, rateLimit } from "@/lib/ratelimit";

export async function POST(req: Request) {
  if (!ownerConfigured()) return fail(503, "Owner unlock is off: set OWNER_PASSCODE in the server settings.");
  if (!rateLimit(`unlock:${clientKey(req)}`, 8, 10 * 60 * 1000)) return fail(429, "Too many tries. Wait a few minutes.");
  const body = await readJson<{ passcode?: unknown }>(req, 10_000);
  if (!body || !checkPasscode(str(body.passcode, 200))) return fail(401, "Wrong passcode.");
  return json({ owner: true }, { headers: { "Set-Cookie": ownerCookie(req, makeOwnerToken()) } });
}
