import { isOwner } from "@/lib/auth";
import { KEYTERMS } from "@/lib/config/owner";
import { sttLive, visitorModeEnabled } from "@/lib/env";
import { fail, json } from "@/lib/http";
import { visitorAllowed } from "@/lib/ratelimit";
import { SttError, transcribe } from "@/lib/stt";

export const maxDuration = 30;

const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

export async function POST(req: Request) {
  const owner = isOwner(req);
  if (!owner && !visitorModeEnabled()) return fail(403, "Visitor mode is off.");
  if (!owner && !visitorAllowed(req, "stt")) return fail(429, "Too many recordings. Try again in a few minutes.");

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return fail(400, "Expected a form with an audio file.");
  }
  const audio = form.get("audio");
  const mode = form.get("mode") === "private" ? "private" : "together";
  if (!(audio instanceof Blob) || audio.size === 0) return fail(400, "No audio received.");
  if (audio.size > MAX_AUDIO_BYTES) return fail(413, "Recording too long. Keep it under 20 seconds.");

  try {
    const result = await transcribe(await audio.arrayBuffer(), audio.type || "audio/mp4", {
      mode,
      live: sttLive(req),
      keyterms: KEYTERMS,
    });
    if (!result.transcript) return fail(422, "Couldn't hear anything. Hold the phone closer and try again.");
    return json(result);
  } catch (err) {
    console.error("[transcribe]", err);
    return fail(502, err instanceof SttError ? err.message : "Speech-to-text failed.", { retry: true });
  }
}
