// Builds an RFC 5322 message for the Gmail API, with an optional inline selfie.

import { bodyToHtml } from "@/lib/email/assemble";

export interface MimeInput {
  from: string; // "Name <addr>" or "addr"
  to: string; // "Name <addr>" or "addr"
  subject: string;
  text: string;
  selfieJpegBase64?: string | null; // raw base64, no data: prefix
  selfieAlt?: string;
}

export function base64url(input: string | Uint8Array): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : Buffer.from(input);
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/** RFC 2047 encoded-word for headers with non-ASCII characters. */
export function encodeHeader(value: string): string {
  if (/^[\x00-\x7F]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

/** "Priya Sharma <priya@x.com>" with the display name safely encoded. */
export function formatAddress(name: string | null | undefined, email: string): string {
  const clean = (name || "").replace(/["\r\n<>]/g, "").trim();
  if (!clean) return email;
  const display = /^[\x20-\x7E]*$/.test(clean) ? `"${clean}"` : encodeHeader(clean);
  return `${display} <${email}>`;
}

function wrap76(b64: string): string {
  return b64.replace(/(.{76})/g, "$1\r\n");
}

function qpSafeText(text: string): string {
  return wrap76(Buffer.from(text.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64"));
}

export function stripHeaderBreaks(v: string): string {
  return v.replace(/[\r\n]+/g, " ").trim();
}

export function buildMime(input: MimeInput, boundarySeed = Date.now().toString(36)): string {
  const altBoundary = `alt_${boundarySeed}`;
  const relBoundary = `rel_${boundarySeed}`;
  const cid = `selfie_${boundarySeed}@whowasthat`;
  const hasSelfie = Boolean(input.selfieJpegBase64);

  const headers = [
    `From: ${stripHeaderBreaks(input.from)}`,
    `To: ${stripHeaderBreaks(input.to)}`,
    `Subject: ${encodeHeader(stripHeaderBreaks(input.subject))}`,
    "MIME-Version: 1.0",
  ];

  const html = bodyToHtml(input.text, hasSelfie ? { selfieCid: cid, selfieAlt: input.selfieAlt } : {});

  const alternative = [
    `--${altBoundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    qpSafeText(input.text),
    `--${altBoundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    qpSafeText(html),
    `--${altBoundary}--`,
  ].join("\r\n");

  if (!hasSelfie) {
    return [
      ...headers,
      `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
      "",
      alternative,
      "",
    ].join("\r\n");
  }

  return [
    ...headers,
    `Content-Type: multipart/related; boundary="${relBoundary}"`,
    "",
    `--${relBoundary}`,
    `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
    "",
    alternative,
    `--${relBoundary}`,
    'Content-Type: image/jpeg; name="selfie.jpg"',
    "Content-Transfer-Encoding: base64",
    `Content-ID: <${cid}>`,
    'Content-Disposition: inline; filename="selfie.jpg"',
    "",
    wrap76(input.selfieJpegBase64!.replace(/\s+/g, "")),
    `--${relBoundary}--`,
    "",
  ].join("\r\n");
}
