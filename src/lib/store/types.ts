import type {
  Contact,
  ContactWithRelations,
  NewContact,
  NewPromise,
  Note,
  PromiseItem,
  PromiseOwner,
  PromiseStatus,
} from "@/lib/types";

export interface ListContactsOptions {
  query?: string;
  since?: string; // ISO timestamp
  eventName?: string;
  priority?: 1 | 2 | 3;
  limit?: number;
}

export interface ListPromisesOptions {
  status?: PromiseStatus | "all";
  owner?: PromiseOwner | "all";
  dueBefore?: string; // YYYY-MM-DD
  limit?: number;
}

export type PromiseWithContact = PromiseItem & { contactName: string | null };

export interface Store {
  readonly kind: "supabase" | "memory";
  createContact(input: NewContact, promises?: NewPromise[]): Promise<ContactWithRelations>;
  updateContact(id: string, patch: Partial<Contact>): Promise<ContactWithRelations | null>;
  getContact(id: string): Promise<ContactWithRelations | null>;
  listContacts(opts?: ListContactsOptions): Promise<ContactWithRelations[]>;
  deleteContact(id: string): Promise<boolean>;
  addPromises(contactId: string, promises: NewPromise[]): Promise<PromiseItem[]>;
  listPromises(opts?: ListPromisesOptions): Promise<PromiseWithContact[]>;
  updatePromise(id: string, patch: Partial<Pick<PromiseItem, "status" | "text" | "due">>): Promise<PromiseItem | null>;
  addNote(contactId: string, text: string, kind?: Note["kind"]): Promise<Note | null>;
}

/** Sort: priority first (1 before 3, unscored after), then tier, then newest. */
export function sortContacts<T extends Contact>(xs: T[]): T[] {
  const p = (c: Contact) => c.priority ?? 9;
  const t = (c: Contact) => c.tier ?? 9;
  return [...xs].sort((a, b) => p(a) - p(b) || t(a) - t(b) || b.metAt.localeCompare(a.metAt));
}

export function matchesQuery(c: ContactWithRelations, q: string): boolean {
  const needle = q.toLowerCase().trim();
  if (!needle) return true;
  const hay = [
    c.name,
    c.email,
    c.company,
    c.role,
    c.seniority,
    c.building,
    c.location,
    c.eventName,
    c.transcript,
    c.privateSummary,
    c.nextStepText,
    ...c.topics,
    ...c.interests,
    ...c.notes.map((n) => n.text),
    ...c.promises.map((p) => p.text),
  ]
    .filter(Boolean)
    .join(" \n ")
    .toLowerCase();
  return needle.split(/\s+/).every((w) => hay.includes(w));
}
