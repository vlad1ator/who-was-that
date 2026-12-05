import { correctTranscript } from "@/lib/config/owner";
import { extractAndDraft, MAX_TRANSCRIPT_CHARS } from "@/lib/ai/draft";
import { isOwner } from "@/lib/auth";
import { DEFAULT_EVENT_NAME, ownerSender } from "@/lib/config/owner";
import { claudeLive, visitorModeEnabled } from "@/lib/env";
import { fail, json, readJson, str } from "@/lib/http";
import { visitorAllowed } from "@/lib/ratelimit";
import { visitorSender } from "@/lib/sender";

export const maxDuration = 45;

interface DraftBody {
  transcript?: unknown;
  eventName?: unknown;
  visitor?: { name?: unknown; about?: unknown; link?: unknown };
}

export async function POST(req: Request) {
  const owner = isOwner(req);
  if (!owner && !visitorModeEnabled()) return fail(403, "Visitor mode is off.");
  if (!owner && !visitorAllowed(req, "draft")) return fail(429, "Too many drafts. Try again in a few minutes.");

  // Only the Together transcript is accepted here. Private notes never reach this route.
  const body = await readJson<DraftBody>(req, 20_000);
  // Typed text gets the same dictionary fixes as speech.
  const transcript = correctTranscript(str(body?.transcript, MAX_TRANSCRIPT_CHARS).trim());
  if (!transcript) return fail(400, "Nothing to draft from.");
  const eventName = str(body?.eventName, 80).trim() || DEFAULT_EVENT_NAME;

  const sender = owner ? ownerSender() : visitorSender(body?.visitor);
  if (!sender) return fail(400, "Add your name in Settings first, so the email can be signed.");

  const result = await extractAndDraft({ transcript, sender, eventName, live: claudeLive(req) });
  return json(result);
}
