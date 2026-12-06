// Which services are live and which run as mocks.
// A service runs live when its keys are set and mock mode is off.
// MOCK_MODE=1 forces every service into mock mode, even with keys set (useful on stage).

import type { ServiceStatus } from "@/lib/types";

function has(...names: string[]): boolean {
  return names.every((n) => Boolean(process.env[n] && process.env[n]!.trim()));
}

export function mockModeForced(): boolean {
  const v = (process.env.MOCK_MODE || "").toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

/** Request-level override: the client can ask for mock mode with this header. */
export const MOCK_HEADER = "x-wwt-mock";

export function requestWantsMock(req: Request | null | undefined): boolean {
  if (!req) return false;
  return req.headers.get(MOCK_HEADER) === "1";
}

export function sttLive(req?: Request | null): boolean {
  return !mockModeForced() && !requestWantsMock(req) && has("DEEPGRAM_API_KEY");
}

export function claudeLive(req?: Request | null): boolean {
  return !mockModeForced() && !requestWantsMock(req) && has("ANTHROPIC_API_KEY");
}

export function gmailLive(req?: Request | null): boolean {
  return (
    !mockModeForced() &&
    !requestWantsMock(req) &&
    has("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GMAIL_REFRESH_TOKEN")
  );
}

/** The store is never request-switchable: data must not split between two stores. */
export function storeLive(): boolean {
  return !mockModeForced() && !!(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL) && has("SUPABASE_SERVICE_ROLE_KEY");
}

export function mcpEnabled(): boolean {
  return has("MCP_API_KEY");
}

export function serviceStatus(req?: Request | null): ServiceStatus {
  return {
    stt: sttLive(req) ? "live" : "mock",
    claude: claudeLive(req) ? "live" : "mock",
    gmail: gmailLive(req) ? "live" : "mock",
    store: storeLive() ? "live" : "mock",
    mcp: mcpEnabled() ? "live" : "off",
  };
}

export const MODELS = {
  draft: process.env.CLAUDE_DRAFT_MODEL || "claude-sonnet-5-5",
  privateNote: process.env.CLAUDE_NOTE_MODEL || "claude-haiku-5-5",
  /** Fast second pass that rewrites an email the quality check still flags. */
  rewrite: process.env.CLAUDE_REWRITE_MODEL || "claude-haiku-5-5",
};

export function visitorModeEnabled(): boolean {
  const v = (process.env.VISITOR_MODE || "on").toLowerCase();
  return !(v === "off" || v === "0" || v === "false");
}
