// Builds the follow-up email from Claude's extraction.
// Claude writes only the opener and the closer; code assembles the rest so the
// structure, the about-me line and the signature are always exactly right.

import { ABOUT_LINKS } from "@/lib/config/owner";
import type { Extraction, NamedLink, SenderProfile } from "@/lib/types";

export const FIRST_NAME_TOKEN = "{{FIRST_NAME}}";

/** No em or en dashes, no markdown emphasis, tidy spacing. */
export function sanitizeText(input: string): string {
  return input
    .replace(/\s*—\s*/g, ", ")
    .replace(/(\d)\s*–\s*(\d)/g, "$1-$2")
    .replace(/\s*–\s*/g, ", ")
    .replace(/\*\*|__/g, "")
    .replace(/,\s*,/g, ",")
    .replace(/[ \t]+/g, " ")
    .replace(/ ([,.!?;:])/g, "$1")
    .trim();
}

function lowerFirst(s: string): string {
  if (s.length < 2) return s.toLowerCase();
  // Keep acronyms and names ("AI", "Priya") as they are.
  if (s[0] === s[0].toUpperCase() && s[1] === s[1].toLowerCase() && !/^I\b/.test(s)) {
    return s[0].toLowerCase() + s.slice(1);
  }
  return s;
}

function stripEndPunct(s: string): string {
  return s.replace(/[\s.;,]+$/g, "");
}

export function joinPhrases(items: string[]): string {
  const parts = items.map((t) => stripEndPunct(lowerFirst(sanitizeText(t)))).filter(Boolean);
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0] + ".";
  if (parts.length === 2) return `${parts[0]}, and ${parts[1]}.`;
  return `${parts.slice(0, -1).join("; ")}; and ${parts[parts.length - 1]}.`;
}

export function firstNameOf(full: string | null | undefined): string | null {
  if (!full) return null;
  const t = full.trim().split(/\s+/)[0];
  if (!t) return null;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function subjectTemplate(sender: SenderProfile, eventName: string): string {
  const ev = eventName.trim() || "today";
  return `${FIRST_NAME_TOKEN} + ${sender.firstName}: ${ev} follow-up`;
}

export function assembleEmail(
  extraction: Pick<Extraction, "opener" | "closer" | "myPromises" | "theirPromises">,
  sender: SenderProfile,
  eventName: string,
): { subject: string; body: string } {
  const lines: string[] = [];
  lines.push(`Hi ${FIRST_NAME_TOKEN},`);
  lines.push("");
  const opener = sanitizeText(extraction.opener || "");
  if (opener) {
    lines.push(opener);
    lines.push("");
  }

  const mine = joinPhrases(extraction.myPromises.map((p) => p.text));
  const theirs = joinPhrases(extraction.theirPromises.map((p) => p.text));
  if (mine) lines.push(`What I'll do: ${mine}`);
  if (theirs) lines.push(`What you mentioned: ${theirs}`);
  if (mine || theirs) lines.push("");

  if (sender.aboutMe) {
    lines.push(`About me: ${withLinkDomains(lowerFirst(sanitizeText(sender.aboutMe)), sender.aboutLinks || [])}`);
    lines.push("");
  }

  const closer = sanitizeText(extraction.closer || "");
  if (closer) {
    lines.push(closer);
    lines.push("");
  }

  for (const s of sender.signature) lines.push(s);

  return { subject: subjectTemplate(sender, eventName), body: lines.join("\n") };
}

/** Puts the recipient's typed first name in. Without a name, falls back gracefully. */
/** "worthstop.com" from "https://www.worthstop.com/". */
export function displayDomain(url: string): string {
  return url.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Plain text: "WorthStop" -> "WorthStop (getworthstop.com)", first mention only. */
export function withLinkDomains(text: string, links: NamedLink[]): string {
  let out = text;
  for (const l of links) {
    const re = new RegExp(`\\b${escapeRegExp(l.name)}\\b(?!\\s*\\()`);
    out = out.replace(re, `${l.name} (${displayDomain(l.url)})`);
  }
  return out;
}

export function fillName(text: string, firstName: string | null | undefined): string {
  const name = (firstName || "").trim();
  if (name) return text.split(FIRST_NAME_TOKEN).join(name);
  return text
    .replace(`Hi ${FIRST_NAME_TOKEN},`, "Hi there,")
    .replace(`${FIRST_NAME_TOKEN} + `, "")
    .split(FIRST_NAME_TOKEN)
    .join("there");
}

/** Words in the body before the signature. */
export function bodyWordCount(body: string, sender: SenderProfile): number {
  let text = body;
  const sigStart = sender.signature[0] ? body.lastIndexOf(`\n${sender.signature[0]}`) : -1;
  if (sigStart > 0) text = body.slice(0, sigStart);
  return text
    .replace(FIRST_NAME_TOKEN, "Name")
    .split(/\s+/)
    .filter((w) => /[A-Za-z0-9]/.test(w)).length;
}

const URL_RE = /\b((?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s<]*)?)/gi;

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Plain text to simple, personal-looking HTML. Links become clickable.
 * "WorthStop (getworthstop.com)" becomes a link on the word WorthStop; a bare name in the
 * About me line links too, in case the domain was edited out. Other URLs and bare domains
 * (the LinkedIn and Calendly lines) link as themselves.
 */
export function bodyToHtml(
  body: string,
  opts: { selfieCid?: string; selfieAlt?: string; namedLinks?: NamedLink[] } = {},
): string {
  const named = opts.namedLinks ?? ABOUT_LINKS;
  const paragraphs = body.split(/\n{2,}/);
  const htmlParas = paragraphs.map((p) => {
    const lines = p.split("\n").map((line) => {
      const anchors: string[] = [];
      const hold = (html: string) => `\u0000${anchors.push(html) - 1}\u0000`;
      let escaped = escapeHtml(line);
      for (const l of named) {
        const name = escapeRegExp(escapeHtml(l.name));
        const domain = escapeRegExp(escapeHtml(displayDomain(l.url)));
        const a = `<a href="${escapeHtml(l.url)}">${escapeHtml(l.name)}</a>`;
        escaped = escaped.replace(new RegExp(`\\b${name}\\s*\\(\\s*(?:https?:\\/\\/)?${domain}\\/?\\s*\\)`, "g"), () => hold(a));
        if (/^About me:/.test(line)) escaped = escaped.replace(new RegExp(`\\b${name}\\b`, "g"), () => hold(a));
      }
      escaped = escaped.replace(URL_RE, (m: string, _g: string, offset: number, whole: string) => {
        const prev = offset > 0 ? whole[offset - 1] : "";
        if (prev === "@" || /[A-Za-z0-9.]/.test(prev)) return m; // part of an email address or word
        const href = m.startsWith("http") ? m : `https://${m}`;
        return hold(`<a href="${href}">${m}</a>`);
      });
      return escaped.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => anchors[Number(i)]);
    });
    return `<p style="margin:0 0 14px 0">${lines.join("<br>")}</p>`;
  });

  if (opts.selfieCid) {
    // The selfie goes right before the signature block (the last paragraph).
    const img = `<p style="margin:0 0 14px 0"><img src="cid:${opts.selfieCid}" alt="${escapeHtml(
      opts.selfieAlt || "Us today",
    )}" width="360" style="max-width:100%;height:auto;border-radius:12px"></p>`;
    htmlParas.splice(Math.max(htmlParas.length - 1, 0), 0, img);
  }

  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#1c1917">${htmlParas.join(
    "",
  )}</div>`;
}
