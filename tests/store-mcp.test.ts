import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMcpServer } from "@/lib/mcp/server";
import { MemoryStore, seedDemo } from "@/lib/store/memory";

type ToolResult = { content: { type: string; text: string }[]; isError?: boolean };
const text = (r: unknown) => (r as ToolResult).content.map((c) => c.text).join("\n");

describe("memory store", () => {
  it("creates, searches, sorts and cascades deletes", async () => {
    const s = new MemoryStore();
    const a = await s.createContact({ name: "Low", priority: 3, topics: ["surfing"] });
    const b = await s.createContact({ name: "High", priority: 1, topics: ["voice agents"] }, [
      { owner: "me", text: "send the deck", dueHint: "tomorrow" },
      { owner: "them", text: "you'll send the repo" },
    ]);
    expect((await s.listContacts()).map((c) => c.name)).toEqual(["High", "Low"]);
    expect((await s.listContacts({ query: "voice" })).map((c) => c.id)).toEqual([b.id]);

    const mine = await s.listPromises({ owner: "me" });
    expect(mine).toHaveLength(1);
    expect(mine[0].contactName).toBe("High");
    await s.updatePromise(mine[0].id, { status: "done" });
    expect(await s.listPromises({ owner: "me" })).toHaveLength(0);

    expect(await s.deleteContact(b.id)).toBe(true);
    expect(await s.listPromises({ status: "all" })).toHaveLength(0);
    expect(await s.getContact(a.id)).not.toBeNull();
  });
});

describe("MCP tools over an in-memory transport", () => {
  async function connect() {
    const store = new MemoryStore();
    await seedDemo(store, "Claude hackathon");
    const server = createMcpServer(async () => store);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(ct);
    return { client, store };
  }

  it("lists the five tools", async () => {
    const { client } = await connect();
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(["add_note", "get_contact", "list_promises", "mark_done", "search_contacts"]);
  });

  it("answers 'who did I meet today' with priorities first", async () => {
    const { client } = await connect();
    const out = text(await client.callTool({ name: "search_contacts", arguments: { since: "today" } }));
    expect(out).toContain("Maya Goldberg");
    expect(out.indexOf("P1")).toBeLessThan(out.indexOf("P3"));
  });

  it("finds a person by first name and shows the private note as private", async () => {
    const { client } = await connect();
    const out = text(await client.callTool({ name: "get_contact", arguments: { name: "maya" } }));
    expect(out).toContain("# Maya Goldberg");
    expect(out).toMatch(/never shared/i);
  });

  it("lists what I owe and marks it done", async () => {
    const { client, store } = await connect();
    const before = text(await client.callTool({ name: "list_promises", arguments: { owner: "me" } }));
    expect(before).toMatch(/WorthStop deck/);
    const line = before.split("\n").find((l) => /WorthStop deck/.test(l))!;
    const promiseId = line.match(/promise id: ([0-9a-f-]{36})/)![1];
    const done = await client.callTool({ name: "mark_done", arguments: { promise_id: promiseId, note: "Sent the deck" } });
    expect((done as ToolResult).isError).toBeFalsy();
    const after = text(await client.callTool({ name: "list_promises", arguments: { owner: "me" } }));
    expect(after).not.toMatch(/WorthStop deck/);
    const ethan = (await store.listContacts({ query: "Ethan" }))[0];
    expect(ethan.notes.some((n) => /Sent the deck/.test(n.text))).toBe(true);

    // contact_id records a follow-up instead
    const sam = (await store.listContacts({ query: "Sam" }))[0];
    await client.callTool({ name: "mark_done", arguments: { contact_id: sam.id } });
    expect((await store.getContact(sam.id))!.emailStatus).toBe("sent");
  });

  it("adds a note, and errors cleanly on unknown ids", async () => {
    const { client, store } = await connect();
    const theo = (await store.listContacts({ query: "Theo" }))[0];
    const ok = await client.callTool({ name: "add_note", arguments: { contact_id: theo.id, text: "Ping about the repo" } });
    expect((ok as ToolResult).isError).toBeFalsy();
    const bad = await client.callTool({ name: "add_note", arguments: { contact_id: "nope", text: "x" } });
    expect((bad as ToolResult).isError).toBe(true);
  });
});
