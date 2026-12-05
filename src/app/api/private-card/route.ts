import { makePrivateCard, mockPrivateCard } from "@/lib/ai/private";
import { isOwner } from "@/lib/auth";
import { claudeLive, visitorModeEnabled } from "@/lib/env";
import { fail, json, readJson, str, strOrNull } from "@/lib/http";
import { visitorAllowed } from "@/lib/ratelimit";
import { isCategory } from "@/lib/tiers";

export const maxDuration = 30;

export async function POST(req: Request) {
  const owner = isOwner(req);
  if (!owner && !visitorModeEnabled()) return fail(403, "Visitor mode is off.");
  if (!owner && !visitorAllowed(req, "private")) return fail(429, "Too many notes. Try again in a few minutes.");

  const body = await readJson<{
    transcript?: unknown;
    context?: { name?: unknown; company?: unknown; role?: unknown; building?: unknown; topics?: unknown };
    fallbackCategory?: unknown;
  }>(req, 20_000);
  const transcript = str(body?.transcript, 2000).trim();
  if (!transcript) return fail(400, "Nothing to score.");
  const fallbackCategory = isCategory(body?.fallbackCategory) ? body!.fallbackCategory : "other";

  // Visitors get a rough local guess: the scoring goals are the owner's, not theirs.
  if (!owner) {
    return json({ card: mockPrivateCard(transcript, "other"), mock: true, rough: true });
  }

  const ctx = body?.context
    ? {
        name: strOrNull(body.context.name, 120),
        company: strOrNull(body.context.company, 120),
        role: strOrNull(body.context.role, 120),
        building: strOrNull(body.context.building, 200),
        topics: Array.isArray(body.context.topics)
          ? (body.context.topics as unknown[]).map((t) => str(t, 80)).filter(Boolean).slice(0, 6)
          : [],
      }
    : null;

  const result = await makePrivateCard({ transcript, context: ctx, fallbackCategory, live: claudeLive(req) });
  return json(result);
}
