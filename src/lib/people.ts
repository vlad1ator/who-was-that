// Search and filter chips for the People list. Pure, so tests cover them.

import type { ContactWithRelations } from "@/lib/types";

export const PEOPLE_CHIPS = ["today", "event", "p1", "owe"] as const;
export type PeopleChip = (typeof PEOPLE_CHIPS)[number];

export interface PeopleFilter {
  q: string;
  /** Chips combine: "This event" plus "I owe" shows what you owe people from this event. */
  chips: PeopleChip[];
  /** The current event (Settings), for the "This event" chip. */
  eventName: string | null;
  /** ISO timestamp of local midnight, for "Today". */
  todayStartIso: string;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "");

/** What the search box looks through: name, company and role, event, and what you talked about. */
export function searchText(c: ContactWithRelations): string {
  return norm(
    [c.name, c.email, c.company, c.role, c.eventName, c.building, c.location, ...c.topics, ...c.interests]
      .filter(Boolean)
      .join(" \n "),
  );
}

/** Every word must appear somewhere, in any order: "voice oakland", "anthropic hackathon". */
export function matchesSearch(c: ContactWithRelations, q: string): boolean {
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = searchText(c);
  return words.every((w) => hay.includes(w));
}

export function sameEvent(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = (a || "").trim().toLowerCase();
  const y = (b || "").trim().toLowerCase();
  return !!x && x === y;
}

export const openIOwe = (c: ContactWithRelations) => c.promises.filter((p) => p.owner === "me" && p.status === "open");

/** Earliest due date among the open things I owe, or null. */
export function nextDue(c: ContactWithRelations): string | null {
  return (
    openIOwe(c)
      .map((p) => p.due)
      .filter((d): d is string => !!d)
      .sort()[0] ?? null
  );
}

export function filterPeople(xs: ContactWithRelations[], f: PeopleFilter): ContactWithRelations[] {
  const on = new Set(f.chips);
  return xs.filter((c) => {
    if (on.has("today") && c.metAt < f.todayStartIso) return false;
    if (on.has("event") && !sameEvent(c.eventName, f.eventName)) return false;
    if (on.has("p1") && c.priority !== 1) return false;
    if (on.has("owe") && openIOwe(c).length === 0) return false;
    return matchesSearch(c, f.q);
  });
}

/** Priority first, then tier, then newest. With "I owe" on: soonest due first, undated after. */
export function sortPeople(xs: ContactWithRelations[], chips: PeopleChip[] = []): ContactWithRelations[] {
  const p = (c: ContactWithRelations) => c.priority ?? 9;
  const t = (c: ContactWithRelations) => c.tier ?? 9;
  const byDefault = (a: ContactWithRelations, b: ContactWithRelations) => p(a) - p(b) || t(a) - t(b) || b.metAt.localeCompare(a.metAt);
  if (!chips.includes("owe")) return [...xs].sort(byDefault);
  return [...xs].sort((a, b) => (nextDue(a) ?? "9999").localeCompare(nextDue(b) ?? "9999") || byDefault(a, b));
}
