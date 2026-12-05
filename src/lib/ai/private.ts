// Note to self -> private card (priority, reason, next action). Never used for email.

import { callStructured } from "@/lib/ai/claude";
import { buildPrivateSystemPrompt, buildPrivateUserPrompt, type PublicContactContext } from "@/lib/ai/prompts";
import { PrivateCardOut } from "@/lib/ai/schemas";
import { OWNER } from "@/lib/config/owner";
import { MODELS } from "@/lib/env";
import { sanitizeText } from "@/lib/email/assemble";
import { isCategory } from "@/lib/tiers";
import type { Category, Priority, PrivateCard } from "@/lib/types";

function clampPriority(n: unknown): Priority {
  const v = Math.round(Number(n));
  if (v <= 1) return 1;
  if (v >= 3) return 3;
  return 2;
}

export function mockPrivateCard(transcript: string, fallbackCategory: Category = "other"): PrivateCard {
  const l = transcript.toLowerCase();
  const priority: Priority = /top priority|priority one|priority 1|must|strong|investor/.test(l)
    ? 1
    : /low priority|no clear fit|not a fit|skip/.test(l)
      ? 3
      : 2;
  const category: Category = /investor/.test(l) ? "worthstop_investor" : fallbackCategory;
  return {
    priority,
    category,
    reason:
      priority === 1
        ? "Strong fit with your top goals."
        : priority === 3
          ? "No clear fit with your goals right now."
          : "Worth a follow-up, not urgent.",
    nextAction: /deck/.test(l) ? "Send the deck" : /intro/.test(l) ? "Make the intro" : "Send a short follow-up",
    dueHint: (l.match(/\b(today|tomorrow|monday|tuesday|wednesday|thursday|friday|next week)\b/) || [])[1] || null,
    seniority: null,
    privateSummary: sanitizeText(transcript).slice(0, 280),
    nameHeard: null,
  };
}

export async function makePrivateCard(input: {
  transcript: string;
  context: PublicContactContext | null;
  fallbackCategory?: Category;
  live: boolean;
}): Promise<{ card: PrivateCard; mock: boolean; warning?: string }> {
  const transcript = input.transcript.slice(0, 2000);
  if (!input.live) return { card: mockPrivateCard(transcript, input.fallbackCategory), mock: true };
  try {
    const out = await callStructured({
      model: MODELS.privateNote,
      system: buildPrivateSystemPrompt(OWNER.firstName),
      user: buildPrivateUserPrompt(transcript, input.context),
      schema: PrivateCardOut,
      maxTokens: 800,
    });
    return {
      card: {
        priority: clampPriority(out.priority),
        category: isCategory(out.category) ? out.category : input.fallbackCategory || "other",
        reason: sanitizeText(out.reason || ""),
        nextAction: sanitizeText(out.next_action || ""),
        dueHint: out.due_hint?.trim() || null,
        seniority: out.seniority?.trim() || null,
        privateSummary: sanitizeText(out.private_summary || transcript.slice(0, 280)),
        nameHeard: out.name_heard?.trim() || null,
      },
      mock: false,
    };
  } catch (err) {
    console.error("[private] Claude failed, using a simple card:", err);
    return {
      card: mockPrivateCard(transcript, input.fallbackCategory),
      mock: false,
      warning: "Claude didn't answer in time, so the priority is a rough guess.",
    };
  }
}
