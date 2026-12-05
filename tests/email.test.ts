import { describe, expect, it } from "vitest";
import {
  assembleEmail,
  bodyToHtml,
  FIRST_NAME_TOKEN,
  fillName,
  firstNameOf,
  joinPhrases,
  sanitizeText,
} from "@/lib/email/assemble";
import { buildMailto, looksLikeEmail } from "@/lib/email/mailto";
import { base64url, buildMime, encodeHeader, formatAddress } from "@/lib/email/mime";
import { ownerSender } from "@/lib/config/owner";
import type { SenderProfile } from "@/lib/types";

const owner = ownerSender();
const visitor: SenderProfile = { kind: "visitor", name: "Alex Rivera", firstName: "Alex", aboutMe: "", signature: ["Alex Rivera"] };

const extraction = {
  opener: "Great talking about voice agents for clinics — and hospital sales.",
  closer: "Coffee in Palo Alto next week?",
  myPromises: [{ text: "Introduce you to two hospital buyers by Wednesday.", dueHint: "Wednesday" }],
  theirPromises: [{ text: "you'll send me the beta link", dueHint: null }],
};

describe("assembleEmail", () => {
  it("builds the fixed structure with greeting token, promises, about-me, closer and signature", () => {
    const { subject, body } = assembleEmail(extraction, owner, "Claude hackathon");
    expect(subject).toBe(`${FIRST_NAME_TOKEN} + Vlad: Claude hackathon follow-up`);
    const lines = body.split("\n");
    expect(lines[0]).toBe(`Hi ${FIRST_NAME_TOKEN},`);
    expect(body).toContain("What I'll do: introduce you to two hospital buyers by Wednesday.");
    expect(body).toContain("What you mentioned: you'll send me the beta link.");
    expect(body).toContain("About me: I run AI House");
    expect(body).toContain("Coffee in Palo Alto next week?");
    expect(body.trimEnd().endsWith("calendly.com/vladiator")).toBe(true);
  });

  it("never contains em or en dashes and has no P.S.", () => {
    const { body } = assembleEmail(extraction, owner, "Claude hackathon");
    expect(body).not.toMatch(/[—–]/);
    expect(body).not.toMatch(/P\.S\./);
  });

  it("skips empty sections", () => {
    const { body } = assembleEmail({ opener: "", closer: "", myPromises: [], theirPromises: [] }, visitor, "Demo day");
    expect(body).toBe(`Hi ${FIRST_NAME_TOKEN},\n\nAlex Rivera`);
  });
});

describe("about-me links", () => {
  it("plain text puts the domain in parentheses after each name", () => {
    const { body } = assembleEmail(extraction, owner, "Claude hackathon");
    expect(body).toContain(
      "About me: I run AI House (theaihouse.ai), a founder community in Palo Alto and San Francisco, and I'm a co-founder of WorthStop (getworthstop.com).",
    );
    expect(body).toContain("linkedin.com/in/vladkuznetsov\ncalendly.com/vladiator");
  });

  it("HTML links the names themselves and keeps the signature clickable", () => {
    const { body } = assembleEmail(extraction, owner, "Claude hackathon");
    const html = bodyToHtml(fillName(body, "Priya"));
    expect(html).toContain('<a href="https://theaihouse.ai">AI House</a>, a founder community');
    expect(html).toContain('co-founder of <a href="https://getworthstop.com">WorthStop</a>.');
    expect(html).not.toContain("(theaihouse.ai)");
    expect(html).not.toContain("(getworthstop.com)");
    expect(html).toContain('<a href="https://linkedin.com/in/vladkuznetsov">linkedin.com/in/vladkuznetsov</a>');
    expect(html).toContain('<a href="https://calendly.com/vladiator">calendly.com/vladiator</a>');
  });

  it("still links the names if the domains were edited out of the About me line", () => {
    const html = bodyToHtml("Hi Priya,\n\nAbout me: I run AI House and co-founded WorthStop.\n\nVlad");
    expect(html).toContain('<a href="https://theaihouse.ai">AI House</a>');
    expect(html).toContain('<a href="https://getworthstop.com">WorthStop</a>');
  });

  it("visitors get no owner links", () => {
    const v = { ...visitor, aboutMe: "I build voice tools." };
    expect(assembleEmail(extraction, v, "x").body).not.toContain("(");
  });
});

describe("text helpers", () => {
  it("sanitizeText replaces dashes and markdown", () => {
    expect(sanitizeText("Great chat — **really** good")).toBe("Great chat, really good");
    expect(sanitizeText("pages 3–5")).toBe("pages 3-5");
  });

  it("joinPhrases lowercases sentence starts but keeps names and acronyms", () => {
    expect(joinPhrases(["Send the deck"])).toBe("send the deck.");
    expect(joinPhrases(["AI House intro", "Send the repo"])).toBe("AI House intro, and send the repo.");
    expect(joinPhrases(["a", "b", "c"])).toBe("a; b; and c.");
  });

  it("fillName fills the token, or falls back to 'there'", () => {
    expect(fillName(`Hi ${FIRST_NAME_TOKEN},`, "Priya")).toBe("Hi Priya,");
    expect(fillName(`Hi ${FIRST_NAME_TOKEN},`, "")).toBe("Hi there,");
    expect(fillName(`${FIRST_NAME_TOKEN} + Vlad: x follow-up`, null)).toBe("Vlad: x follow-up");
    expect(firstNameOf("  priya raman ")).toBe("Priya");
  });

  it("bodyToHtml links URLs, leaves emails alone, puts the selfie before the signature", () => {
    const html = bodyToHtml("Hi Priya,\n\nWrite me at vlad@example.com\n\nVlad\ncalendly.com/vladiator", {
      selfieCid: "s1@x",
      selfieAlt: "Us",
    });
    expect(html).toContain('href="https://calendly.com/vladiator"');
    expect(html).not.toContain('href="https://example.com"');
    expect(html.indexOf("cid:s1@x")).toBeLessThan(html.indexOf("calendly.com/vladiator"));
    expect(html.indexOf("cid:s1@x")).toBeGreaterThan(html.indexOf("Write me"));
  });
});

describe("mailto", () => {
  it("encodes line breaks as CRLF and escapes characters", () => {
    const href = buildMailto("a@b.co", "Hi + you", "Line 1\nLine 2 & more");
    expect(href.startsWith("mailto:a@b.co?")).toBe(true);
    expect(href).toContain("%0D%0A");
    expect(href).not.toMatch(/[\n&]more/);
    expect(href).toContain("subject=Hi%20%2B%20you");
  });

  it("validates emails loosely", () => {
    expect(looksLikeEmail("priya@clinicall.ai")).toBe(true);
    expect(looksLikeEmail("priya@clinicall")).toBe(false);
    expect(looksLikeEmail("priya clinicall.ai")).toBe(false);
  });
});

describe("MIME", () => {
  it("encodes non-ASCII headers and names", () => {
    expect(encodeHeader("Plain")).toBe("Plain");
    expect(encodeHeader("Zoë + Vlad")).toMatch(/^=\?UTF-8\?B\?/);
    expect(formatAddress("Priya Raman", "p@x.co")).toBe('"Priya Raman" <p@x.co>');
    expect(formatAddress('Evil"\r\nBcc: x', "p@x.co")).toBe('"EvilBcc: x" <p@x.co>');
    expect(base64url("??>")).not.toMatch(/[+/=]/);
  });

  it("builds multipart/alternative without a selfie", () => {
    const mime = buildMime({ from: "a@x.co", to: "b@y.co", subject: "Hi", text: "Hello\n\nVlad" }, "seed");
    expect(mime).toContain('Content-Type: multipart/alternative; boundary="alt_seed"');
    expect(mime).not.toContain("multipart/related");
  });

  it("wraps text, html and an inline selfie in multipart/related", () => {
    const mime = buildMime(
      { from: "a@x.co", to: "b@y.co", subject: "Hi", text: "Hello\n\nVlad", selfieJpegBase64: "AAAA", selfieAlt: "Selfie" },
      "seed",
    );
    expect(mime).toContain("multipart/related");
    expect(mime).toContain("Content-ID: <selfie_seed@whowasthat>");
    expect(mime).toContain("Content-Type: image/jpeg");
  });

  it("strips header injection from subject and recipients", () => {
    const mime = buildMime({ from: "a@x.co", to: "b@y.co\r\nBcc: evil@z.co", subject: "Hi\r\nBcc: evil@z.co", text: "x" }, "s");
    const headerBlock = mime.split("\r\n\r\n")[0];
    expect(headerBlock.split("\r\n").some((l) => l.startsWith("Bcc:"))).toBe(false);
  });
});
