// Whitelists and type-checks contact fields coming from the phone.

import { isCategory } from "@/lib/tiers";
import type { Contact, NewPromise, NextStepType } from "@/lib/types";
import { NEXT_STEP_TYPES } from "@/lib/types";

const STR_FIELDS: [keyof Contact, number][] = [
  ["name", 120],
  ["email", 254],
  ["company", 120],
  ["role", 120],
  ["seniority", 80],
  ["building", 300],
  ["location", 120],
  ["priorityReason", 400],
  ["nextStepText", 300],
  ["nextStepDue", 10],
  ["eventName", 80],
  ["metAt", 40],
  ["transcript", 2000],
  ["emailSubject", 300],
  ["emailBody", 5000],
  ["emailSentAt", 40],
  ["gmailMessageId", 120],
  ["privateNote", 2000],
  ["privateSummary", 600],
];

const EMAIL_STATUSES = ["none", "draft", "sent", "mailto", "failed"];

export function contactPatchFromBody(b: Record<string, unknown> | null | undefined): Partial<Contact> {
  const out: Partial<Contact> = {};
  if (!b) return out;
  for (const [k, max] of STR_FIELDS) {
    if (!(k in b)) continue;
    const v = b[k as string];
    if (v === null) (out as Record<string, unknown>)[k] = null;
    else if (typeof v === "string") (out as Record<string, unknown>)[k] = v.slice(0, max);
  }
  if ("bayArea" in b) out.bayArea = typeof b.bayArea === "boolean" ? b.bayArea : null;
  if ("interests" in b) out.interests = strArray(b.interests);
  if ("topics" in b) out.topics = strArray(b.topics);
  if ("category" in b && isCategory(b.category)) out.category = b.category;
  if ("tier" in b) out.tier = b.tier === 1 || b.tier === 2 || b.tier === 3 ? b.tier : null;
  if ("priority" in b) out.priority = b.priority === 1 || b.priority === 2 || b.priority === 3 ? b.priority : null;
  if ("nextStepType" in b && (NEXT_STEP_TYPES as readonly string[]).includes(b.nextStepType as string)) {
    out.nextStepType = b.nextStepType as NextStepType;
  }
  if ("emailStatus" in b && EMAIL_STATUSES.includes(b.emailStatus as string)) {
    out.emailStatus = b.emailStatus as Contact["emailStatus"];
  }
  if ("metLat" in b) out.metLat = typeof b.metLat === "number" && Number.isFinite(b.metLat) ? b.metLat : null;
  if ("metLng" in b) out.metLng = typeof b.metLng === "number" && Number.isFinite(b.metLng) ? b.metLng : null;
  if ("selfieThumb" in b) {
    const s = b.selfieThumb;
    out.selfieThumb = typeof s === "string" && s.startsWith("data:image/") && s.length < 200_000 ? s : null;
  }
  return out;
}

function strArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x) => typeof x === "string").map((x) => (x as string).slice(0, 120)).slice(0, 10) : [];
}

export function promisesFromBody(v: unknown): NewPromise[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((p) => {
      const o = (p || {}) as Record<string, unknown>;
      const text = typeof o.text === "string" ? o.text.trim().slice(0, 300) : "";
      return {
        owner: o.owner === "them" ? "them" : "me",
        text,
        dueHint: typeof o.dueHint === "string" ? o.dueHint.slice(0, 60) : null,
        due: typeof o.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.due) ? o.due : null,
      } as NewPromise;
    })
    .filter((p) => p.text)
    .slice(0, 8);
}
