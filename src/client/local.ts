"use client";

// Everything kept on this phone. Visitors' contacts live only here.
// Storage can be missing or full (private mode, quota), so every call is wrapped.

import { clearLocalPhotos, deleteLocalPhoto } from "@/client/photos";
import type { ContactWithRelations, NewContact, NewPromise, Note, PromiseItem } from "@/lib/types";

export interface LocalSettings {
  eventName: string;
  visitor: { name: string; about: string; link: string };
  forceMock: boolean;
  stampLocation: boolean;
}

const SETTINGS_KEY = "wwt:settings";
const CONTACTS_KEY = "wwt:contacts";
const UNSYNCED_KEY = "wwt:unsynced";

export const DEFAULT_SETTINGS: LocalSettings = {
  eventName: "",
  visitor: { name: "", about: "", link: "" },
  forceMock: false,
  stampLocation: true,
};

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function getSettings(): LocalSettings {
  const s = read<Partial<LocalSettings>>(SETTINGS_KEY, {});
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    visitor: { ...DEFAULT_SETTINGS.visitor, ...(s.visitor || {}) },
  };
}

export function saveSettings(patch: Partial<LocalSettings>): LocalSettings {
  const next = { ...getSettings(), ...patch };
  write(SETTINGS_KEY, next);
  window.dispatchEvent(new Event("wwt:settings"));
  return next;
}

function uid(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// ---------- local contacts (visitors, and owner fallback) ----------

export function listLocalContacts(): ContactWithRelations[] {
  return read<ContactWithRelations[]>(CONTACTS_KEY, []);
}

function saveLocalContacts(xs: ContactWithRelations[]) {
  write(CONTACTS_KEY, xs);
}

export function createLocalContact(input: NewContact, promises: NewPromise[] = []): ContactWithRelations {
  const now = new Date().toISOString();
  const id = uid();
  const c: ContactWithRelations = {
    id,
    createdAt: now,
    updatedAt: now,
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
    metAt: now,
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
    ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)),
    promises: promises.map(
      (p): PromiseItem => ({
        id: uid(),
        contactId: id,
        owner: p.owner,
        text: p.text,
        dueHint: p.dueHint ?? null,
        due: p.due ?? null,
        status: "open",
        createdAt: now,
        doneAt: null,
      }),
    ),
    notes: [],
  };
  const xs = listLocalContacts();
  xs.unshift(c);
  saveLocalContacts(xs);
  return c;
}

export function getLocalContact(id: string): ContactWithRelations | null {
  return listLocalContacts().find((c) => c.id === id) || null;
}

export function updateLocalContact(id: string, patch: Partial<ContactWithRelations>): ContactWithRelations | null {
  const xs = listLocalContacts();
  const i = xs.findIndex((c) => c.id === id);
  if (i < 0) return null;
  xs[i] = { ...xs[i], ...patch, updatedAt: new Date().toISOString() };
  saveLocalContacts(xs);
  return xs[i];
}

export function deleteLocalContact(id: string) {
  saveLocalContacts(listLocalContacts().filter((c) => c.id !== id));
  void deleteLocalPhoto(id);
}

export function setLocalPromise(contactId: string, promiseId: string, status: "open" | "done") {
  const c = getLocalContact(contactId);
  if (!c) return;
  updateLocalContact(contactId, {
    promises: c.promises.map((p) =>
      p.id === promiseId ? { ...p, status, doneAt: status === "done" ? new Date().toISOString() : null } : p,
    ),
  });
}

export function addLocalNote(contactId: string, text: string, kind: Note["kind"] = "note") {
  const c = getLocalContact(contactId);
  if (!c) return;
  updateLocalContact(contactId, {
    notes: [...c.notes, { id: uid(), contactId, kind, text, createdAt: new Date().toISOString() }],
  });
}

// ---------- owner saves that failed to reach the server ----------

export interface UnsyncedItem {
  localId: string;
  contact: NewContact;
  promises: NewPromise[];
  failedAt: string;
  /** IndexedDB key of the full-size selfie kept on the phone, uploaded once the contact syncs. */
  photoKey?: string;
}

export function listUnsynced(): UnsyncedItem[] {
  return read<UnsyncedItem[]>(UNSYNCED_KEY, []);
}

export function queueUnsynced(contact: NewContact, promises: NewPromise[], photoKey?: string): UnsyncedItem {
  const item: UnsyncedItem = { localId: uid(), contact, promises, failedAt: new Date().toISOString(), ...(photoKey ? { photoKey } : {}) };
  const xs = listUnsynced();
  xs.push(item);
  write(UNSYNCED_KEY, xs);
  return item;
}

export function removeUnsynced(localId: string) {
  write(
    UNSYNCED_KEY,
    listUnsynced().filter((x) => x.localId !== localId),
  );
}

export function clearAllLocal() {
  try {
    window.localStorage.removeItem(CONTACTS_KEY);
    window.localStorage.removeItem(UNSYNCED_KEY);
    window.localStorage.removeItem(SETTINGS_KEY);
  } catch {
    /* ignore */
  }
  void clearLocalPhotos();
}
