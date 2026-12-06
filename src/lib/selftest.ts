// Live check of every service with the keys the server actually has.
// Used by Settings > "Check my setup" (owner only) and by `npm run check:setup`.
// Costs: one second of silent audio on Deepgram and two tiny Claude calls.

import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";
import { KEYTERMS } from "@/lib/config/owner";
import { MODELS, mockModeForced } from "@/lib/env";
import { PHOTO_BUCKET } from "@/lib/photos";
import { deepgramUrl } from "@/lib/stt";

export interface CheckResult {
  service: string;
  ok: boolean;
  skipped?: boolean;
  detail: string;
  hint?: string;
}

/** One second of 16 kHz mono silence as a WAV file. */
export function silentWav(seconds = 1, rate = 16_000): Uint8Array {
  const samples = rate * seconds;
  const buf = new ArrayBuffer(44 + samples * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + samples * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, samples * 2, true);
  return new Uint8Array(buf);
}

const missing = (service: string, vars: string, hint: string): CheckResult => ({
  service,
  ok: false,
  skipped: true,
  detail: `Not set: ${vars}`,
  hint,
});

async function checkDeepgram(fetchImpl: typeof fetch): Promise<CheckResult> {
  const service = "Deepgram (speech to text)";
  const key = process.env.DEEPGRAM_API_KEY;
  if (!key) return missing(service, "DEEPGRAM_API_KEY", "Add your Deepgram key. Without it, recordings return a demo transcript.");
  const call = (url: string) =>
    fetchImpl(url, {
      method: "POST",
      headers: { Authorization: `Token ${key}`, "Content-Type": "audio/wav" },
      body: silentWav() as unknown as BodyInit,
    });
  try {
    let res = await call(deepgramUrl(KEYTERMS));
    let note = "with keyterms";
    if (res.status === 400) {
      res = await call(deepgramUrl([]));
      note = "keyterms rejected, works without them";
    }
    if (res.ok) return { service, ok: true, detail: `Key works (${note}).` };
    const hint =
      res.status === 401 || res.status === 403
        ? "Key rejected. Create a new key in the Deepgram console (Member role is enough) and paste it again."
        : res.status === 402
          ? "Out of credit. Add credit in the Deepgram console."
          : "Unexpected answer from Deepgram.";
    return { service, ok: false, detail: `HTTP ${res.status}`, hint };
  } catch (e) {
    return { service, ok: false, detail: (e as Error).message, hint: "Network error reaching Deepgram." };
  }
}

async function checkClaude(): Promise<CheckResult[]> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) {
    return [missing("Claude (drafts and notes)", "ANTHROPIC_API_KEY", "Add your Anthropic API key. Without it, drafts use a simple template.")];
  }
  const client = new Anthropic({ apiKey: key, maxRetries: 0, timeout: 20_000 });
  const one = async (label: string, model: string): Promise<CheckResult> => {
    const service = `Claude ${label} (${model})`;
    const t0 = Date.now();
    try {
      await client.messages.create({ model, max_tokens: 8, messages: [{ role: "user", content: "Reply with: ok" }] });
      return { service, ok: true, detail: `Answered in ${((Date.now() - t0) / 1000).toFixed(1)} s.` };
    } catch (e) {
      const status = (e as { status?: number }).status;
      const hint =
        status === 401
          ? "Key rejected. Make a new key in the Claude Console."
          : status === 404
            ? `Model not found. Set ${label === "drafts" ? "CLAUDE_DRAFT_MODEL" : "CLAUDE_NOTE_MODEL"} to a model your key can use.`
            : status === 429
              ? "Rate limited or out of credit. Check billing in the Claude Console."
              : undefined;
      return { service, ok: false, detail: status ? `HTTP ${status}` : (e as Error).message, hint };
    }
  };
  return Promise.all([one("drafts", MODELS.draft), one("notes", MODELS.privateNote)]);
}

async function checkGmail(fetchImpl: typeof fetch): Promise<CheckResult> {
  const service = "Gmail (sending)";
  const vars = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GMAIL_REFRESH_TOKEN"].filter((k) => !process.env[k]);
  if (vars.length) return missing(service, vars.join(", "), "Follow the Gmail steps in the README. Without them, Send runs in demo mode.");
  if (!process.env.OWNER_FROM_EMAIL) {
    return { service, ok: false, detail: "Not set: OWNER_FROM_EMAIL", hint: "Set it to the Gmail address you signed in with." };
  }
  try {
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
    const data = (await res.json().catch(() => ({}))) as { access_token?: string; scope?: string; error?: string };
    if (!res.ok || !data.access_token) {
      const hint =
        data.error === "invalid_grant"
          ? "Refresh token expired or revoked. Get a new one (README, Gmail step 4)."
          : data.error === "invalid_client"
            ? "Client ID or secret is wrong, or the token came from a different OAuth client."
            : undefined;
      return { service, ok: false, detail: `Google said: ${data.error || res.status}`, hint };
    }
    const scopes = data.scope || "";
    if (scopes && !scopes.includes("gmail.send")) {
      return { service, ok: false, detail: "Token works but lacks gmail.send", hint: "Redo the token step with the gmail.send scope." };
    }
    return { service, ok: true, detail: `Token works. Sends as ${process.env.OWNER_FROM_EMAIL}.` };
  } catch (e) {
    return { service, ok: false, detail: (e as Error).message, hint: "Network error reaching Google." };
  }
}

async function checkSupabase(): Promise<CheckResult> {
  const service = "Supabase (contacts)";
  const vars = ["SUPABASE_SERVICE_ROLE_KEY"].concat(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL ? [] : ["NEXT_PUBLIC_SUPABASE_URL"]).filter((k) => !process.env[k]);
  if (vars.length) {
    return missing(service, vars.join(", "), "Without Supabase, contacts live in server memory and can vanish. Follow the Supabase steps in the README.");
  }
  try {
    const db = createClient((process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const results = await Promise.all(
      ["contacts", "promises", "notes"].map((t) => db.from(t).select("id", { count: "exact", head: true })),
    );
    const bad = results.find((r) => r.error);
    if (bad?.error) {
      const msg = bad.error.message || String(bad.error.code);
      const hint = /does not exist|schema cache|relation/i.test(msg)
        ? "Tables missing. Run supabase/schema.sql in the Supabase SQL Editor."
        : /JWT|apikey|Invalid API key/i.test(msg)
          ? "Use the service_role key (Project Settings > API), not the anon key."
          : undefined;
      return { service, ok: false, detail: msg, hint };
    }
    return { service, ok: true, detail: `Tables ready, ${results[0].count ?? 0} contacts saved.` };
  } catch (e) {
    return { service, ok: false, detail: (e as Error).message, hint: "Check SUPABASE_URL (https://<project>.supabase.co)." };
  }
}

async function checkPhotos(): Promise<CheckResult | null> {
  const service = "Supabase (full-size photos)";
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null; // the contacts line already says what's missing
  const fix = "Run supabase/schema.sql again in the Supabase SQL Editor (safe to re-run).";
  try {
    const db = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const col = await db.from("contacts").select("selfie_path", { head: true, count: "exact" });
    if (col.error) return { service, ok: false, detail: "Column selfie_path missing", hint: fix };
    const { data, error } = await db.storage.getBucket(PHOTO_BUCKET);
    if (error || !data) {
      return { service, ok: false, detail: `Bucket "${PHOTO_BUCKET}" not found`, hint: `${fix} The first upload also creates it.` };
    }
    if (data.public) {
      return { service, ok: false, detail: `Bucket "${PHOTO_BUCKET}" is public`, hint: "Make it private: Storage > selfies > Edit bucket > Public off." };
    }
    return { service, ok: true, detail: `Private bucket "${PHOTO_BUCKET}" ready.` };
  } catch (e) {
    return { service, ok: false, detail: (e as Error).message, hint: fix };
  }
}

function checkOwnerAndMcp(): CheckResult[] {
  const out: CheckResult[] = [];
  const pass = process.env.OWNER_PASSCODE || "";
  out.push(
    pass.length >= 8
      ? { service: "Owner passcode", ok: true, detail: "Set." }
      : { service: "Owner passcode", ok: false, detail: pass ? "Shorter than 8 characters" : "Not set: OWNER_PASSCODE", hint: "Pick 8+ characters." },
  );
  out.push(
    (process.env.SESSION_SECRET || "").length >= 32
      ? { service: "Session secret", ok: true, detail: "Set." }
      : {
          service: "Session secret",
          ok: false,
          skipped: !process.env.SESSION_SECRET,
          detail: process.env.SESSION_SECRET ? "Shorter than 32 characters" : "Not set: SESSION_SECRET",
          hint: "Optional but better: 32+ random characters (openssl rand -hex 32).",
        },
  );
  const mcp = process.env.MCP_API_KEY || "";
  out.push(
    mcp.length >= 24
      ? { service: "MCP for Claude", ok: true, detail: "Endpoint on at /api/mcp." }
      : {
          service: "MCP for Claude",
          ok: false,
          skipped: !mcp,
          detail: mcp ? "MCP_API_KEY shorter than 24 characters" : "Off (MCP_API_KEY not set)",
          hint: "Set MCP_API_KEY to a long random string to let Claude read your contacts.",
        },
  );
  return out;
}

export async function runSelfTest(fetchImpl: typeof fetch = fetch): Promise<{ mockForced: boolean; results: CheckResult[] }> {
  const [dg, claude, gmail, db, photos] = await Promise.all([
    checkDeepgram(fetchImpl),
    checkClaude(),
    checkGmail(fetchImpl),
    checkSupabase(),
    checkPhotos(),
  ]);
  return { mockForced: mockModeForced(), results: [...checkOwnerAndMcp(), dg, ...claude, gmail, db, ...(photos ? [photos] : [])] };
}
