// vCard 3.0 for "Save to Contacts". Version 3.0 because iPhone Contacts, macOS and Google
// Contacts all read it, including an embedded JPEG photo.
// Pure functions: the server route and the phone (for contacts kept only on the phone) share them.

import type { Contact, Note } from "@/lib/types";

type VCardContact = Pick<Contact, "name" | "email" | "company" | "role" | "eventName" | "metAt" | "building" | "transcript"> & {
  notes?: Pick<Note, "kind" | "text">[];
};

export interface VCardOptions {
  /** Raw base64 JPEG (no data: prefix). */
  photoJpegBase64?: string | null;
  /** For the "Met at" date. Defaults to the device's zone. */
  timeZone?: string;
}

/** Escapes a text value: backslash, newline, comma and semicolon (RFC 2426). */
export function escapeVCard(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

/** Folds a line to 75 octets, continuation lines start with one space. Never splits a UTF-8 character. */
export function foldLine(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (bytes + n > limit) {
      out.push(cur);
      cur = " ";
      bytes = 1;
      limit = 75;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join("\r\n");
}

const LINKEDIN_RE = /(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([A-Za-z0-9\-_%]{2,100})/i;

/** A LinkedIn profile URL if one was typed into a note or said in the recap, else null. */
export function findLinkedIn(c: VCardContact): string | null {
  // Only what the card already shows publicly: notes you typed and the recap. Private notes stay out.
  const hay = [...(c.notes || []).filter((n) => n.kind === "note").map((n) => n.text), c.transcript || "", c.building || ""];
  for (const text of hay) {
    const m = LINKEDIN_RE.exec(text);
    if (m) return `https://www.linkedin.com/in/${m[1].replace(/\/+$/, "")}`;
  }
  return null;
}

function splitName(full: string): { given: string; family: string } {
  const parts = full.trim().split(/\s+/);
  if (parts.length < 2) return { given: parts[0] || "", family: "" };
  return { given: parts.slice(0, -1).join(" "), family: parts[parts.length - 1] };
}

export function buildVCard(c: VCardContact, opts: VCardOptions = {}): string {
  const lines: string[] = ["BEGIN:VCARD", "VERSION:3.0"];
  const name = (c.name || "").trim();
  const display = name || (c.email || "").trim() || "Unnamed";
  const { given, family } = splitName(name);
  lines.push(`N:${escapeVCard(family)};${escapeVCard(given)};;;`);
  lines.push(`FN:${escapeVCard(display)}`);
  if (c.company?.trim()) lines.push(`ORG:${escapeVCard(c.company.trim())}`);
  if (c.role?.trim()) lines.push(`TITLE:${escapeVCard(c.role.trim())}`);
  if (c.email?.trim()) lines.push(`EMAIL;TYPE=INTERNET:${c.email.trim()}`);
  const linkedin = findLinkedIn(c);
  if (linkedin) {
    // The item label shows as "LinkedIn" on iPhone and Mac.
    lines.push(`item1.URL:${linkedin}`, "item1.X-ABLabel:LinkedIn");
  }
  const met = c.metAt ? new Date(c.metAt) : null;
  const when =
    met && !Number.isNaN(met.getTime())
      ? met.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: opts.timeZone })
      : null;
  const noteParts = [
    c.eventName && when ? `Met at ${c.eventName} on ${when}.` : c.eventName ? `Met at ${c.eventName}.` : when ? `Met on ${when}.` : "",
    c.building ? `Building: ${c.building}.` : "",
  ].filter(Boolean);
  if (noteParts.length) lines.push(`NOTE:${escapeVCard(noteParts.join(" "))}`);
  const photo = (opts.photoJpegBase64 || "").replace(/\s+/g, "");
  if (photo) lines.push(`PHOTO;ENCODING=b;TYPE=JPEG:${photo}`);
  lines.push("END:VCARD");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

/** "Priya Raman.vcf": letters of any language, digits, spaces, dot, dash and underscore only. */
export function vcardFileName(c: Pick<Contact, "name" | "email">): string {
  const base = (c.name || c.email || "contact")
    .normalize("NFC")
    .replace(/[^\p{L}\p{N} ._-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return `${base || "contact"}.vcf`;
}
