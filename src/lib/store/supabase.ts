// Supabase (Postgres) store. Server-side only: uses the service role key, which bypasses
// row-level security. RLS is on with no policies, so the public anon key can read nothing.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { resolveDueHint } from "@/lib/dates";
import type { Contact, ContactWithRelations, NewContact, NewPromise, Note, PromiseItem } from "@/lib/types";
import {
  matchesQuery,
  sortContacts,
  type ListContactsOptions,
  type ListPromisesOptions,
  type PromiseWithContact,
  type Store,
} from "@/lib/store/types";

type Row = Record<string, unknown>;

const CONTACT_FIELDS: [keyof Contact, string][] = [
  ["id", "id"],
  ["createdAt", "created_at"],
  ["updatedAt", "updated_at"],
  ["name", "name"],
  ["email", "email"],
  ["company", "company"],
  ["role", "role"],
  ["seniority", "seniority"],
  ["building", "building"],
  ["location", "location"],
  ["bayArea", "bay_area"],
  ["interests", "interests"],
  ["topics", "topics"],
  ["category", "category"],
  ["tier", "tier"],
  ["priority", "priority"],
  ["priorityReason", "priority_reason"],
  ["nextStepType", "next_step_type"],
  ["nextStepText", "next_step_text"],
  ["nextStepDue", "next_step_due"],
  ["eventName", "event_name"],
  ["metAt", "met_at"],
  ["metLat", "met_lat"],
  ["metLng", "met_lng"],
  ["transcript", "transcript"],
  ["emailSubject", "email_subject"],
  ["emailBody", "email_body"],
  ["emailStatus", "email_status"],
  ["emailSentAt", "email_sent_at"],
  ["gmailMessageId", "gmail_message_id"],
  ["selfieThumb", "selfie_thumb"],
  ["selfiePath", "selfie_path"],
  ["privateNote", "private_note"],
  ["privateSummary", "private_summary"],
];

export function contactToRow(c: Partial<Contact>): Row {
  const row: Row = {};
  for (const [k, col] of CONTACT_FIELDS) {
    if (k === "id" || k === "createdAt") continue;
    if (c[k] !== undefined) row[col] = c[k];
  }
  return row;
}

export function rowToContact(r: Row): Contact {
  const c: Record<string, unknown> = {};
  for (const [k, col] of CONTACT_FIELDS) c[k] = r[col] ?? null;
  c.interests = Array.isArray(r.interests) ? r.interests : [];
  c.topics = Array.isArray(r.topics) ? r.topics : [];
  c.category = (r.category as string) || "other";
  c.nextStepType = (r.next_step_type as string) || "none";
  c.emailStatus = (r.email_status as string) || "none";
  return c as unknown as Contact;
}

export function rowToPromise(r: Row): PromiseItem {
  return {
    id: String(r.id),
    contactId: String(r.contact_id),
    owner: r.owner === "them" ? "them" : "me",
    text: String(r.text ?? ""),
    dueHint: (r.due_hint as string) ?? null,
    due: (r.due as string) ?? null,
    status: r.status === "done" ? "done" : "open",
    createdAt: String(r.created_at),
    doneAt: (r.done_at as string) ?? null,
  };
}

export function rowToNote(r: Row): Note {
  return {
    id: String(r.id),
    contactId: String(r.contact_id),
    kind: r.kind === "private" ? "private" : "note",
    text: String(r.text ?? ""),
    createdAt: String(r.created_at),
  };
}

function withRelations(r: Row): ContactWithRelations {
  const promises = Array.isArray(r.promises) ? (r.promises as Row[]).map(rowToPromise) : [];
  const notes = Array.isArray(r.notes) ? (r.notes as Row[]).map(rowToNote) : [];
  promises.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  notes.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { ...rowToContact(r), promises, notes };
}

const SELECT = "*, promises(*), notes(*)";

export class SupabaseStore implements Store {
  readonly kind = "supabase" as const;
  private db: SupabaseClient;

  constructor(url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!, key = process.env.SUPABASE_SERVICE_ROLE_KEY!) {
    this.db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  async createContact(input: NewContact, promises: NewPromise[] = []): Promise<ContactWithRelations> {
    const { data, error } = await this.db.from("contacts").insert(contactToRow(input as Partial<Contact>)).select("id").single();
    if (error) throw new Error(`Supabase insert failed: ${error.message}`);
    const id = String((data as Row).id);
    await this.addPromises(id, promises);
    return (await this.getContact(id))!;
  }

  async updateContact(id: string, patch: Partial<Contact>): Promise<ContactWithRelations | null> {
    const row = contactToRow(patch);
    row.updated_at = new Date().toISOString();
    const { error } = await this.db.from("contacts").update(row).eq("id", id);
    if (error) throw new Error(`Supabase update failed: ${error.message}`);
    return this.getContact(id);
  }

  async getContact(id: string): Promise<ContactWithRelations | null> {
    const { data, error } = await this.db.from("contacts").select(SELECT).eq("id", id).maybeSingle();
    if (error) throw new Error(`Supabase read failed: ${error.message}`);
    return data ? withRelations(data as Row) : null;
  }

  async listContacts(opts: ListContactsOptions = {}): Promise<ContactWithRelations[]> {
    let q = this.db.from("contacts").select(SELECT).order("met_at", { ascending: false }).limit(500);
    if (opts.since) q = q.gte("met_at", opts.since);
    if (opts.eventName) q = q.ilike("event_name", opts.eventName);
    if (opts.priority) q = q.eq("priority", opts.priority);
    const { data, error } = await q;
    if (error) throw new Error(`Supabase list failed: ${error.message}`);
    let xs = (data as Row[]).map(withRelations);
    if (opts.query) xs = xs.filter((c) => matchesQuery(c, opts.query!));
    return sortContacts(xs).slice(0, opts.limit ?? 200);
  }

  async deleteContact(id: string): Promise<boolean> {
    const { error, count } = await this.db.from("contacts").delete({ count: "exact" }).eq("id", id);
    if (error) throw new Error(`Supabase delete failed: ${error.message}`);
    return (count ?? 0) > 0;
  }

  async addPromises(contactId: string, promises: NewPromise[]): Promise<PromiseItem[]> {
    if (promises.length === 0) return [];
    const rows = promises.map((p) => ({
      contact_id: contactId,
      owner: p.owner,
      text: p.text,
      due_hint: p.dueHint ?? null,
      due: p.due ?? resolveDueHint(p.dueHint ?? null),
    }));
    const { data, error } = await this.db.from("promises").insert(rows).select("*");
    if (error) throw new Error(`Supabase promise insert failed: ${error.message}`);
    return (data as Row[]).map(rowToPromise);
  }

  async listPromises(opts: ListPromisesOptions = {}): Promise<PromiseWithContact[]> {
    let q = this.db
      .from("promises")
      .select("*, contacts(name)")
      .order("due", { ascending: true, nullsFirst: false })
      .limit(opts.limit ?? 100);
    const status = opts.status ?? "open";
    if (status !== "all") q = q.eq("status", status);
    if (opts.owner && opts.owner !== "all") q = q.eq("owner", opts.owner);
    if (opts.dueBefore) q = q.lte("due", opts.dueBefore);
    const { data, error } = await q;
    if (error) throw new Error(`Supabase promise list failed: ${error.message}`);
    return (data as Row[]).map((r) => ({
      ...rowToPromise(r),
      contactName: ((r.contacts as Row | null)?.name as string) ?? null,
    }));
  }

  async updatePromise(
    id: string,
    patch: Partial<Pick<PromiseItem, "status" | "text" | "due">>,
  ): Promise<PromiseItem | null> {
    const row: Row = {};
    if (patch.status) {
      row.status = patch.status;
      row.done_at = patch.status === "done" ? new Date().toISOString() : null;
    }
    if (patch.text !== undefined) row.text = patch.text;
    if (patch.due !== undefined) row.due = patch.due;
    const { data, error } = await this.db.from("promises").update(row).eq("id", id).select("*").maybeSingle();
    if (error) throw new Error(`Supabase promise update failed: ${error.message}`);
    return data ? rowToPromise(data as Row) : null;
  }

  async addNote(contactId: string, text: string, kind: Note["kind"] = "note"): Promise<Note | null> {
    const { data, error } = await this.db
      .from("notes")
      .insert({ contact_id: contactId, text, kind })
      .select("*")
      .maybeSingle();
    if (error) throw new Error(`Supabase note insert failed: ${error.message}`);
    return data ? rowToNote(data as Row) : null;
  }
}
