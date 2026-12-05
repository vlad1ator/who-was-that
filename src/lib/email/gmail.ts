// Sends mail as the owner through the Gmail API, using a stored refresh token.
// Scope needed: https://www.googleapis.com/auth/gmail.send

import { base64url } from "@/lib/email/mime";

let cached: { token: string; expiresAt: number } | null = null;

export class GmailError extends Error {
  constructor(
    message: string,
    public readonly hint?: string,
  ) {
    super(message);
  }
}

export async function getAccessToken(fetchImpl: typeof fetch = fetch): Promise<string> {
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;

  const res = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID || "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
      refresh_token: process.env.GMAIL_REFRESH_TOKEN || "",
      grant_type: "refresh_token",
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !data.access_token) {
    const expired = data.error === "invalid_grant";
    throw new GmailError(
      `Google sign-in failed: ${data.error || res.status}`,
      expired
        ? "The Gmail sign-in expired or was revoked. Run `npm run gmail:token` again and update GMAIL_REFRESH_TOKEN in Vercel."
        : "Check GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GMAIL_REFRESH_TOKEN.",
    );
  }
  cached = { token: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 3000) * 1000 };
  return data.access_token;
}

export async function sendRawEmail(
  mime: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string; threadId: string }> {
  const token = await getAccessToken(fetchImpl);
  const res = await fetchImpl("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: base64url(mime) }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    id?: string;
    threadId?: string;
    error?: { message?: string; status?: string };
  };
  if (!res.ok || !data.id) {
    throw new GmailError(
      `Gmail refused the message: ${data.error?.message || res.status}`,
      res.status === 403
        ? "The Gmail API may be off for this Google Cloud project, or the token lacks the gmail.send scope."
        : undefined,
    );
  }
  return { id: data.id, threadId: data.threadId || "" };
}

/** For tests. */
export function _resetTokenCache() {
  cached = null;
}
