import { randomUUID } from "node:crypto";
import { isOwner } from "@/lib/auth";
import { OWNER } from "@/lib/config/owner";
import { gmailLive } from "@/lib/env";
import { GmailError, sendRawEmail } from "@/lib/email/gmail";
import { looksLikeEmail } from "@/lib/email/mailto";
import { buildMime, formatAddress } from "@/lib/email/mime";
import { fail, json, readJson, str, strOrNull } from "@/lib/http";

export const maxDuration = 30;

const MAX_SELFIE_B64 = 1_500_000; // about 1.1 MB of JPEG

export async function POST(req: Request) {
  if (!isOwner(req)) return fail(401, "Only the owner can send through Gmail. Visitors send from their own mail app.");

  const body = await readJson<{
    to?: unknown;
    toName?: unknown;
    subject?: unknown;
    body?: unknown;
    selfie?: unknown;
  }>(req, 2_200_000);
  if (!body) return fail(400, "Bad request.");

  const to = str(body.to, 254).trim();
  const toName = strOrNull(body.toName, 120);
  const subject = str(body.subject, 300).trim();
  const text = str(body.body, 5000).trim();
  if (!looksLikeEmail(to)) return fail(400, "That email address doesn't look right.");
  if (!subject || !text) return fail(400, "The email is empty.");

  let selfie: string | null = null;
  if (typeof body.selfie === "string" && body.selfie) {
    selfie = body.selfie.replace(/^data:image\/\w+;base64,/, "");
    if (selfie.length > MAX_SELFIE_B64) return fail(413, "The selfie is too large.");
  }

  if (!gmailLive(req)) {
    return json({ id: `mock-${randomUUID()}`, threadId: "", mock: true });
  }
  if (!OWNER.fromEmail) return fail(500, "Set OWNER_FROM_EMAIL in the server settings.");

  const mime = buildMime({
    from: formatAddress(OWNER.name, OWNER.fromEmail),
    to: formatAddress(toName, to),
    subject,
    text,
    selfieJpegBase64: selfie,
    selfieAlt: "Us today",
  });

  try {
    const sent = await sendRawEmail(mime);
    return json({ ...sent, mock: false });
  } catch (err) {
    console.error("[send]", err);
    const hint = err instanceof GmailError ? err.hint : undefined;
    return fail(502, err instanceof Error ? err.message : "Gmail send failed.", { hint, fallback: "mailto" });
  }
}
