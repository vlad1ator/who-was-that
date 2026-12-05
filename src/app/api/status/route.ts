import { isOwner, ownerConfigured } from "@/lib/auth";
import { DEFAULT_EVENT_NAME, OWNER } from "@/lib/config/owner";
import { mockModeForced, serviceStatus, visitorModeEnabled } from "@/lib/env";
import { json } from "@/lib/http";

export async function GET(req: Request) {
  const owner = isOwner(req);
  return json({
    owner,
    ownerConfigured: ownerConfigured(),
    ownerName: OWNER.name,
    ownerFirstName: OWNER.firstName,
    fromEmail: owner ? OWNER.fromEmail || null : null,
    defaultEventName: DEFAULT_EVENT_NAME,
    services: serviceStatus(req),
    mockForced: mockModeForced(),
    visitorMode: visitorModeEnabled(),
    mcpPath: "/api/mcp",
  });
}
