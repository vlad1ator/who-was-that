// In-memory store for mock mode and tests. Data lives as long as the server process.
// On Vercel that means a warm function instance: fine for trying the flow, not for keeping data.

import { randomUUID } from "node:crypto";
import { resolveDueHint, startOfTodayIso } from "@/lib/dates";
import type { Contact, ContactWithRelations, NewContact, NewPromise, Note, PromiseItem } from "@/lib/types";
import {
  matchesQuery,
  sortContacts,
  type ListContactsOptions,
  type ListPromisesOptions,
  type PromiseWithContact,
  type Store,
} from "@/lib/store/types";

export function blankContact(input: NewContact, now = new Date()): Contact {
  const ts = now.toISOString();
  return {
    id: randomUUID(),
    createdAt: ts,
    updatedAt: ts,
    name: null,
    email: null,
    company: null,
    role: null,
    seniority: null,
    building: null,
    location: null,
    bayArea: null,
    interests: [],
    topics: [],
    category: "other",
    tier: null,
    priority: null,
    priorityReason: null,
    nextStepType: "none",
    nextStepText: null,
    nextStepDue: null,
    eventName: null,
    metAt: ts,
    metLat: null,
    metLng: null,
    transcript: null,
    emailSubject: null,
    emailBody: null,
    emailStatus: "none",
    emailSentAt: null,
    gmailMessageId: null,
    selfieThumb: null,
    selfiePath: null,
    privateNote: null,
    privateSummary: null,
    ...stripUndefined(input),
  } as Contact;
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

export class MemoryStore implements Store {
  readonly kind = "memory" as const;
  private contacts = new Map<string, Contact>();
  private promises = new Map<string, PromiseItem>();
  private notes = new Map<string, Note>();

  private withRelations(c: Contact): ContactWithRelations {
    return {
      ...c,
      promises: [...this.promises.values()]
        .filter((p) => p.contactId === c.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
      notes: [...this.notes.values()]
        .filter((n) => n.contactId === c.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    };
  }

  async createContact(input: NewContact, promises: NewPromise[] = []): Promise<ContactWithRelations> {
    const c = blankContact(input);
    this.contacts.set(c.id, c);
    await this.addPromises(c.id, promises);
    return this.withRelations(c);
  }

  async updateContact(id: string, patch: Partial<Contact>): Promise<ContactWithRelations | null> {
    const c = this.contacts.get(id);
    if (!c) return null;
    const { id: _ignore, createdAt: _c, ...rest } = patch;
    void _ignore;
    void _c;
    const next = { ...c, ...stripUndefined(rest), updatedAt: new Date().toISOString() } as Contact;
    this.contacts.set(id, next);
    return this.withRelations(next);
  }

  async getContact(id: string): Promise<ContactWithRelations | null> {
    const c = this.contacts.get(id);
    return c ? this.withRelations(c) : null;
  }

  async listContacts(opts: ListContactsOptions = {}): Promise<ContactWithRelations[]> {
    let xs = [...this.contacts.values()].map((c) => this.withRelations(c));
    if (opts.since) xs = xs.filter((c) => c.metAt >= opts.since!);
    if (opts.eventName) xs = xs.filter((c) => (c.eventName || "").toLowerCase() === opts.eventName!.toLowerCase());
    if (opts.priority) xs = xs.filter((c) => c.priority === opts.priority);
    if (opts.query) xs = xs.filter((c) => matchesQuery(c, opts.query!));
    return sortContacts(xs).slice(0, opts.limit ?? 200);
  }

  async deleteContact(id: string): Promise<boolean> {
    const existed = this.contacts.delete(id);
    for (const [pid, p] of this.promises) if (p.contactId === id) this.promises.delete(pid);
    for (const [nid, n] of this.notes) if (n.contactId === id) this.notes.delete(nid);
    return existed;
  }

  async addPromises(contactId: string, promises: NewPromise[]): Promise<PromiseItem[]> {
    if (!this.contacts.has(contactId)) return [];
    const now = new Date().toISOString();
    return promises.map((p) => {
      const item: PromiseItem = {
        id: randomUUID(),
        contactId,
        owner: p.owner,
        text: p.text,
        dueHint: p.dueHint ?? null,
        due: p.due ?? resolveDueHint(p.dueHint ?? null),
        status: "open",
        createdAt: now,
        doneAt: null,
      };
      this.promises.set(item.id, item);
      return item;
    });
  }

  async listPromises(opts: ListPromisesOptions = {}): Promise<PromiseWithContact[]> {
    const status = opts.status ?? "open";
    const owner = opts.owner ?? "all";
    let xs = [...this.promises.values()];
    if (status !== "all") xs = xs.filter((p) => p.status === status);
    if (owner !== "all") xs = xs.filter((p) => p.owner === owner);
    if (opts.dueBefore) xs = xs.filter((p) => p.due !== null && p.due <= opts.dueBefore!);
    xs.sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.createdAt.localeCompare(b.createdAt));
    return xs.slice(0, opts.limit ?? 100).map((p) => ({ ...p, contactName: this.contacts.get(p.contactId)?.name ?? null }));
  }

  async updatePromise(
    id: string,
    patch: Partial<Pick<PromiseItem, "status" | "text" | "due">>,
  ): Promise<PromiseItem | null> {
    const p = this.promises.get(id);
    if (!p) return null;
    const next: PromiseItem = {
      ...p,
      ...stripUndefined(patch),
      doneAt: patch.status === "done" ? new Date().toISOString() : patch.status === "open" ? null : p.doneAt,
    };
    this.promises.set(id, next);
    return next;
  }

  async addNote(contactId: string, text: string, kind: Note["kind"] = "note"): Promise<Note | null> {
    if (!this.contacts.has(contactId)) return null;
    const n: Note = { id: randomUUID(), contactId, kind, text, createdAt: new Date().toISOString() };
    this.notes.set(n.id, n);
    return n;
  }
}

/** Fictional people so the MCP connector and the People list have something to show in mock mode. */
export async function seedDemo(store: Store, eventName = "Claude hackathon"): Promise<void> {
  // Spread the demo people over the last few hours, so they always read as "earlier today".
  const now = Date.now();
  const sinceMidnight = (now - Date.parse(startOfTodayIso())) / 60_000;
  const scale = Math.min(1, Math.max(0, sinceMidnight - 2) / 300);
  const minutesAgo = (m: number) => new Date(now - Math.max(1, m * scale) * 60_000).toISOString();

  await store.createContact(
    {
      name: "Maya Goldberg",
      company: "Hearthline",
      building: "voice agents for home care",
      topics: ["voice agents for home care", "payer workflows"],
      category: "voice_ai_leader",
      tier: 1,
      priority: 1,
      priorityReason: "Voice AI founder, ahead on home care.",
      bayArea: true,
      location: "San Francisco",
      nextStepType: "intro",
      nextStepText: "Intro to two home care agency owners",
      eventName,
      metAt: minutesAgo(300),
      emailStatus: "sent",
      emailSentAt: minutesAgo(299),
      transcript:
        "This is Maya, she's building voice agents for home care. I'll introduce her to two agency owners by Wednesday, and she'll send me the beta link.",
      privateSummary: "Strong voice AI founder; possible advisor fit.",
    },
    [
      { owner: "me", text: "introduce you to two home care agency owners by Wednesday", dueHint: "Wednesday" },
      { owner: "them", text: "you'll send me the beta link", dueHint: null },
    ],
  );
  await store.createContact(
    {
      name: "Ethan Brooks",
      company: "Northline Capital",
      building: "mobility and climate investing",
      topics: ["EV infrastructure", "WorthStop seed round"],
      category: "worthstop_investor",
      tier: 1,
      priority: 1,
      priorityReason: "Investor interested in WorthStop.",
      bayArea: false,
      location: "New York",
      nextStepType: "call",
      nextStepText: "Call next week",
      eventName,
      metAt: minutesAgo(255),
      emailStatus: "sent",
      emailSentAt: minutesAgo(254),
    },
    [
      { owner: "me", text: "send you the WorthStop deck tomorrow", dueHint: "tomorrow" },
      { owner: "them", text: "you'll intro me to your partner who covers EV", dueHint: null },
    ],
  );
  await store.createContact(
    {
      name: "Rosa Alvarez",
      company: "ChargeHub",
      role: "EV charging partnerships",
      topics: ["charging data", "pilot budget"],
      category: "worthstop_partner",
      tier: 1,
      priority: 2,
      bayArea: true,
      location: "San Jose",
      nextStepType: "call",
      nextStepText: "Intro call next week",
      eventName,
      metAt: minutesAgo(120),
      emailStatus: "sent",
      emailSentAt: minutesAgo(119),
    },
    [
      { owner: "me", text: "send you our one-pager on Monday", dueHint: "Monday" },
      { owner: "them", text: "you'll check pilot budget this quarter", dueHint: "this quarter" },
    ],
  );
  await store.createContact(
    {
      name: "Theo Nakamura",
      building: "MCP servers for robots",
      topics: ["MCP for robotics", "next hackathon"],
      category: "bay_area_builder",
      tier: 3,
      priority: 2,
      bayArea: true,
      location: "Oakland",
      nextStepType: "coffee",
      eventName,
      metAt: minutesAgo(90),
      emailStatus: "sent",
      emailSentAt: minutesAgo(89),
    },
    [{ owner: "them", text: "you'll send me your repo", dueHint: null }],
  );
  await store.createContact({
    name: "Sam Chen",
    topics: ["LLM evals", "surfing"],
    category: "other",
    tier: null,
    priority: 3,
    priorityReason: "Nice chat, no clear fit right now.",
    eventName,
    metAt: minutesAgo(60),
    emailStatus: "none",
  });
}
