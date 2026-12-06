"use client";

import { getSettings } from "@/client/local";
import type { PublicContactContext } from "@/lib/ai/prompts";
import type {
  Category,
  Contact,
  ContactWithRelations,
  DraftResult,
  NewContact,
  NewPromise,
  PrivateCard,
  ServiceStatus,
} from "@/lib/types";

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}, timeoutMs = 20_000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const headers = new Headers(init.headers);
  if (getSettings().forceMock) headers.set("x-wwt-mock", "1");
  try {
    const res = await fetch(path, { ...init, headers, signal: ctrl.signal, credentials: "same-origin" });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new ApiError(String(data.error || `Request failed (${res.status})`), res.status, data);
    return data as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if ((err as Error).name === "AbortError") throw new ApiError("That took too long. Check the connection and try again.", 0);
    throw new ApiError("No connection. Check your signal and try again.", 0);
  } finally {
    clearTimeout(timer);
  }
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export interface StatusResponse {
  owner: boolean;
  ownerConfigured: boolean;
  ownerName: string;
  ownerFirstName: string;
  fromEmail: string | null;
  defaultEventName: string;
  services: ServiceStatus;
  mockForced: boolean;
  visitorMode: boolean;
  mcpPath: string;
}

export const api = {
  status: () => call<StatusResponse>("/api/status", { cache: "no-store" }, 10_000),

  selftest: () =>
    call<{ mockForced: boolean; results: { service: string; ok: boolean; skipped?: boolean; detail: string; hint?: string }[] }>(
      "/api/selftest",
      { method: "POST" },
      60_000,
    ),

  unlock: (passcode: string) => call<{ owner: boolean }>("/api/auth/unlock", jsonInit("POST", { passcode })),
  lock: () => call<{ owner: boolean }>("/api/auth/lock", { method: "POST" }),

  transcribe: (blob: Blob, mode: "together" | "private") => {
    const form = new FormData();
    const ext = blob.type.includes("webm") ? "webm" : blob.type.includes("aac") ? "aac" : "m4a";
    form.append("audio", blob, `note.${ext}`);
    form.append("mode", mode);
    return call<{ transcript: string; provider: string; mock: boolean }>(
      "/api/transcribe",
      { method: "POST", body: form },
      25_000,
    );
  },

  draft: (transcript: string, eventName: string, visitor?: { name: string; about: string; link: string }) =>
    call<DraftResult>("/api/draft", jsonInit("POST", { transcript, eventName, visitor }), 40_000),

  privateCard: (transcript: string, context: PublicContactContext | null, fallbackCategory?: Category) =>
    call<{ card: PrivateCard; mock: boolean; rough?: boolean; warning?: string }>(
      "/api/private-card",
      jsonInit("POST", { transcript, context, fallbackCategory }),
      30_000,
    ),

  send: (p: { to: string; toName: string | null; subject: string; body: string; selfie?: string | null }) =>
    call<{ id: string; threadId: string; mock: boolean }>("/api/send", jsonInit("POST", p), 30_000),

  listContacts: (q?: string) =>
    call<{ contacts: ContactWithRelations[]; store: string }>(`/api/contacts${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  getContact: (id: string) => call<{ contact: ContactWithRelations }>(`/api/contacts/${encodeURIComponent(id)}`),
  createContact: (contact: NewContact, promises: NewPromise[]) =>
    call<{ contact: ContactWithRelations }>("/api/contacts", jsonInit("POST", { contact, promises })),
  updateContact: (id: string, contact: Partial<Contact>, addPromises?: NewPromise[]) =>
    call<{ contact: ContactWithRelations }>(
      `/api/contacts/${encodeURIComponent(id)}`,
      jsonInit("PATCH", { contact, addPromises }),
    ),
  deleteContact: (id: string) => call<{ deleted: boolean }>(`/api/contacts/${encodeURIComponent(id)}`, { method: "DELETE" }),
  addNote: (id: string, text: string) =>
    call<{ note: unknown }>(`/api/contacts/${encodeURIComponent(id)}/notes`, jsonInit("POST", { text })),
  setPromise: (id: string, status: "open" | "done") =>
    call<{ promise: unknown }>(`/api/promises/${encodeURIComponent(id)}`, jsonInit("PATCH", { status })),

  /** Full-size selfie: the JPEG bytes go up as-is. */
  uploadPhoto: (id: string, jpeg: Blob) =>
    call<{ selfiePath: string; warning?: string }>(
      `/api/contacts/${encodeURIComponent(id)}/photo`,
      { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: jpeg },
      45_000,
    ),
  /** A short-lived URL for the full-size selfie; 404 when the contact only has a thumbnail. */
  photoUrl: (id: string) => call<{ url: string; expiresIn: number }>(`/api/contacts/${encodeURIComponent(id)}/photo`, {}, 15_000),
  vcardUrl: (id: string) => `/api/contacts/${encodeURIComponent(id)}/vcard`,
};
