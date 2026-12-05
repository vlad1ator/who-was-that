import { GOALS } from "@/lib/config/owner";
import { CATEGORIES, type Category, type Tier } from "@/lib/types";

export function isCategory(v: unknown): v is Category {
  return typeof v === "string" && (CATEGORIES as readonly string[]).includes(v);
}

/**
 * Tier from category and location.
 * Investors keep their tier anywhere. Everyone else outside the Bay Area drops one tier.
 * Unknown location counts as Bay Area: the event is in San Francisco.
 */
export function computeTier(category: Category, bayArea: boolean | null): Tier {
  const base = GOALS[category]?.baseTier ?? null;
  if (base === null) return null;
  if (category === "worthstop_investor") return base;
  if (bayArea === false) {
    if (base === 1) return 2;
    if (base === 2) return 3;
    return null;
  }
  return base;
}

export function tierLabel(tier: Tier): string {
  return tier === null ? "No tier" : `Tier ${tier}`;
}

export function categoryLabel(category: Category): string {
  return GOALS[category]?.label ?? "Other";
}
