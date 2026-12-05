// Streamable HTTP MCP endpoint, stateless: a fresh server per request.
// Add it in Claude as a custom connector: URL https://<your-app>/api/mcp,
// "No sign-in", request header  Authorization: Bearer <MCP_API_KEY>.

import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { checkMcpKey } from "@/lib/auth";
import { mcpEnabled } from "@/lib/env";
import { createMcpServer } from "@/lib/mcp/server";
import { getStore } from "@/lib/store";

export const maxDuration = 60;

async function handle(req: Request): Promise<Response> {
  if (!mcpEnabled()) {
    return Response.json({ error: "MCP is off. Set MCP_API_KEY in the server settings." }, { status: 503 });
  }
  if (!checkMcpKey(req)) {
    return Response.json(
      { jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized: send Authorization: Bearer <MCP_API_KEY>" }, id: null },
      { status: 401 },
    );
  }
  const server = createMcpServer(getStore);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  // JSON response mode: the reply is complete when handleRequest resolves.
  return transport.handleRequest(req);
}

export async function POST(req: Request) {
  return handle(req);
}

export async function GET(req: Request) {
  return handle(req);
}

export async function DELETE(req: Request) {
  return handle(req);
}
