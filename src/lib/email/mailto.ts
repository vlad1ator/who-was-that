// A mailto: link that opens the person's own mail app with everything filled in.
// Used by visitors (who have no Gmail connection here) and as the owner's fallback.

export function buildMailto(to: string, subject: string, body: string): string {
  const enc = (s: string) => encodeURIComponent(s.replace(/\r\n/g, "\n")).replace(/%0A/g, "%0D%0A");
  const params = [`subject=${enc(subject)}`, `body=${enc(body)}`].join("&");
  return `mailto:${encodeURIComponent(to.trim()).replace(/%40/g, "@")}?${params}`;
}

/** Loose check: something@something.tld, no spaces. */
export function looksLikeEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
}
