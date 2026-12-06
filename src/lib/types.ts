// Shared types used by the server, the UI and the MCP server.

export const CATEGORIES = [
  "worthstop_investor",
  "voice_ai_leader",
  "worthstop_partner",
  "ai_pm_leader",
  "bay_area_builder",
  "other",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const NEXT_STEP_TYPES = ["coffee", "call", "intro", "send", "none"] as const;
export type NextStepType = (typeof NEXT_STEP_TYPES)[number];

export type Tier = 1 | 2 | 3 | null;
export type Priority = 1 | 2 | 3;

export type PromiseOwner = "me" | "them";
export type PromiseStatus = "open" | "done";

export interface PromiseItem {
  id: string;
  contactId: string;
  owner: PromiseOwner;
  text: string;
  dueHint: string | null;
  due: string | null; // ISO date (YYYY-MM-DD)
  status: PromiseStatus;
  createdAt: string;
  doneAt: string | null;
}

export interface Note {
  id: string;
  contactId: string;
  kind: "note" | "private";
  text: string;
  createdAt: string;
}

export type EmailStatus = "none" | "draft" | "sent" | "mailto" | "failed";

export interface Contact {
  id: string;
  createdAt: string;
  updatedAt: string;
  name: string | null;
  email: string | null;
  company: string | null;
  role: string | null;
  seniority: string | null;
  building: string | null;
  location: string | null;
  bayArea: boolean | null;
  interests: string[];
  topics: string[];
  category: Category;
  tier: Tier;
  priority: Priority | null;
  priorityReason: string | null;
  nextStepType: NextStepType;
  nextStepText: string | null;
  nextStepDue: string | null;
  eventName: string | null;
  metAt: string;
  metLat: number | null;
  metLng: number | null;
  transcript: string | null; // the "Together" recap, cleaned
  emailSubject: string | null;
  emailBody: string | null;
  emailStatus: EmailStatus;
  emailSentAt: string | null;
  gmailMessageId: string | null;
  selfieThumb: string | null; // small JPEG data URL (320 px), for lists and cards
  selfiePath: string | null; // full-size photo (about 1200 px) in photo storage; set by the server only
  privateNote: string | null; // the "Note to self" transcript, never emailed
  privateSummary: string | null;
}

export interface ContactWithRelations extends Contact {
  promises: PromiseItem[];
  notes: Note[];
}

export type NewContact = Partial<Omit<Contact, "id" | "createdAt" | "updatedAt">> & {
  metAt?: string;
};

export interface NewPromise {
  owner: PromiseOwner;
  text: string;
  dueHint?: string | null;
  due?: string | null;
}

/** What Claude extracts from a "Together" recap. */
export interface Extraction {
  cleanedTranscript: string;
  nameHeard: string | null;
  company: string | null;
  role: string | null;
  seniority: string | null;
  building: string | null;
  location: string | null;
  bayArea: boolean | null;
  interests: string[];
  topics: string[];
  category: Category;
  myPromises: { text: string; dueHint: string | null }[];
  theirPromises: { text: string; dueHint: string | null }[];
  /** agreed: both sides already settled this plan in the conversation (a meeting, call or intro). */
  nextStep: { type: NextStepType; text: string | null; dueHint: string | null; agreed: boolean };
  /** The hook: one specific sentence about what they said. */
  opener: string;
  /** Every promise, once, as natural sentences. Empty when nobody promised anything. */
  commitments: string;
  /** The ask: the next step only. */
  closer: string;
  uncertain: string[];
}

/** What Claude produces from a private "Note to self". */
export interface PrivateCard {
  priority: Priority;
  category: Category;
  reason: string;
  nextAction: string;
  dueHint: string | null;
  seniority: string | null;
  privateSummary: string;
  nameHeard: string | null;
}

/** Who the email is from. The owner profile lives in config; visitors send their own. */
export interface SenderProfile {
  kind: "owner" | "visitor";
  name: string;
  firstName: string;
  aboutMe: string | null;
  /** Names in the about-me line that link somewhere, e.g. WorthStop -> https://getworthstop.com */
  aboutLinks?: NamedLink[];
  signature: string[];
}

export interface NamedLink {
  name: string;
  url: string;
}

export interface DraftResult {
  extraction: Extraction;
  tier: Tier;
  subject: string; // contains {{FIRST_NAME}}
  body: string; // contains {{FIRST_NAME}}
  mock: boolean;
  warning?: string;
  /** What the quality check fixed, what is left, and whether Claude rewrote the email. */
  quality?: { fixes: string[]; issues: string[]; rewritten: boolean };
}

export interface ServiceStatus {
  stt: "live" | "mock";
  claude: "live" | "mock";
  gmail: "live" | "mock";
  store: "live" | "mock";
  mcp: "live" | "off";
}
