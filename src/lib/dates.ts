// Turns spoken timing ("by Wednesday", "tomorrow", "next week") into a date.
// Returns null when the hint is vague. All dates are calendar dates (YYYY-MM-DD).

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

function iso(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDays(d: Date, n: number): Date {
  const r = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  r.setDate(r.getDate() + n);
  return r;
}

export function resolveDueHint(hint: string | null | undefined, now: Date = new Date()): string | null {
  if (!hint) return null;
  const h = hint.toLowerCase();

  const isoMatch = h.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;

  if (/\b(today|tonight|this evening)\b/.test(h)) return iso(now);
  if (/\btomorrow\b/.test(h)) return iso(addDays(now, 1));
  if (/\bend of (the )?week\b|\bthis week\b/.test(h)) {
    const toFriday = (5 - now.getDay() + 7) % 7;
    return iso(addDays(now, toFriday));
  }
  if (/\bnext week\b/.test(h)) {
    const toMonday = ((1 - now.getDay() + 7) % 7) || 7;
    return iso(addDays(now, toMonday));
  }
  if (/\bin a week\b|\bone week\b/.test(h)) return iso(addDays(now, 7));
  if (/\bnext month\b/.test(h)) return iso(addDays(now, 30));

  for (let i = 0; i < DAYS.length; i++) {
    if (new RegExp(`\\b${DAYS[i]}\\b`).test(h)) {
      let delta = (i - now.getDay() + 7) % 7;
      if (delta === 0) delta = 7;
      if (/\bnext\b/.test(h) && delta < 7) {
        // "next Wednesday" said on a Monday usually still means this coming Wednesday.
        // Keep the nearest one; people correct it in the app if needed.
      }
      return iso(addDays(now, delta));
    }
  }
  return null;
}

export function formatDue(isoDate: string | null): string {
  if (!isoDate) return "";
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

/** The owner's timezone. The server runs in UTC on Vercel, so "today" must be computed here. */
export const OWNER_TZ = process.env.OWNER_TZ || "America/Los_Angeles";

/** Midnight today in the given timezone, as an ISO timestamp. */
export function startOfTodayIso(tz: string = OWNER_TZ, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const wallMs = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  const offsetMs = wallMs - Math.floor(now.getTime() / 1000) * 1000;
  return new Date(Date.UTC(get("year"), get("month") - 1, get("day")) - offsetMs).toISOString();
}

/** "Dec 5, 2026, 7:20 PM" in the owner's timezone. */
export function formatDateTime(iso: string | null, tz: string = OWNER_TZ): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-US", { timeZone: tz, dateStyle: "medium", timeStyle: "short" });
}
