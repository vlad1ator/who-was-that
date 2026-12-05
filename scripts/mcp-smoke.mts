// Talks to the MCP endpoint the way Claude does, and calls every tool.
//
// Local (starts the built app in mock mode with demo people):
//   npm run build && npm run test:mcp
// Against your deployed app:
//   MCP_URL=https://<your-app>.vercel.app/api/mcp MCP_API_KEY=<key> npm run test:mcp
//   (add MCP_WRITE=1 to also test add_note and mark_done, which change real data)

import { spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

type ToolResult = { content?: { type: string; text?: string }[]; isError?: boolean };

const textOf = (r: unknown) =>
  ((r as ToolResult).content || [])
    .filter((c) => c.type === "text")
    .map((c) => c.text)
    .join("\n");

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, () => {
      const addr = srv.address();
      srv.close(() => resolve(typeof addr === "object" && addr ? addr.port : 0));
    });
    srv.on("error", reject);
  });
}

let server: ChildProcess | null = null;
let url = process.env.MCP_URL || "";
let key = process.env.MCP_API_KEY || "";
const local = !url;
const write = local || process.env.MCP_WRITE === "1";

function check(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
  console.log(`  ✓ ${msg}`);
}

try {
  if (local) {
    const port = await freePort();
    key = "mcp-smoke-key-mcp-smoke-key-123";
    url = `http://127.0.0.1:${port}/api/mcp`;
    server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(port), "-H", "127.0.0.1"], {
      detached: true,
      env: { ...process.env, MOCK_MODE: "1", MCP_API_KEY: key, SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "" },
      stdio: ["ignore", "ignore", "inherit"],
    });
    const start = Date.now();
    for (;;) {
      try {
        if ((await fetch(`http://127.0.0.1:${port}/api/status`)).ok) break;
      } catch {
        /* not yet */
      }
      if (Date.now() - start > 30_000) throw new Error("Server did not start");
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  if (!key) throw new Error("Set MCP_API_KEY");
  console.log(`MCP endpoint: ${url}`);

  const noKey = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  check(noKey.status === 401, "refuses requests without the key (401)");

  const client = new Client({ name: "wwt-smoke", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }),
  );
  check(true, "connects with Authorization: Bearer");

  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  check(
    ["add_note", "get_contact", "list_promises", "mark_done", "search_contacts"].every((n) => names.includes(n)),
    `lists tools: ${names.join(", ")}`,
  );

  const today = textOf(await client.callTool({ name: "search_contacts", arguments: { since: "today" } }));
  console.log("\n" + today.split("\n").slice(0, 8).join("\n") + "\n");
  check(today.length > 0, "search_contacts(since: today) answers");

  const owed = textOf(await client.callTool({ name: "list_promises", arguments: { owner: "me", status: "open" } }));
  check(owed.length > 0, "list_promises(owner: me) answers");

  if (local) {
    const maya = textOf(await client.callTool({ name: "get_contact", arguments: { name: "Maya" } }));
    check(/Maya Goldberg/.test(maya), "get_contact finds Maya by first name");
    check(/never shared/i.test(maya), "the owner's private note is labeled as private");
  }

  const prompts = await client.listPrompts().catch(() => ({ prompts: [] as { name: string }[] }));
  check(prompts.prompts.some((p) => p.name === "evening_digest"), "offers the evening_digest prompt");

  if (write) {
    const search = textOf(await client.callTool({ name: "search_contacts", arguments: { query: "Theo" } }));
    const id = search.match(/id: ([0-9a-f-]{36})/)?.[1];
    check(id, "search result includes contact ids");
    const noted = await client.callTool({ name: "add_note", arguments: { contact_id: id, text: "Smoke test note" } });
    check(!(noted as ToolResult).isError, "add_note works");
    const done = await client.callTool({ name: "mark_done", arguments: { contact_id: id } });
    check(!(done as ToolResult).isError, "mark_done works");
  }

  await client.close();
  console.log("\nMCP smoke test passed.");
} catch (e) {
  console.error("\nMCP smoke test FAILED:", (e as Error).message);
  process.exitCode = 1;
} finally {
  if (server?.pid) {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {
      /* gone */
    }
  }
  setTimeout(() => process.exit(process.exitCode ?? 0), 200);
}
