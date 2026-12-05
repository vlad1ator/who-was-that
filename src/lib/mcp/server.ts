// Remote MCP server over the owner's contacts, so Claude can work with the day's people later:
// "Who did I meet today and what did I promise?", "Add my top three to HubSpot".

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { formatDateTime, formatDue, OWNER_TZ, startOfTodayIso } from "@/lib/dates";
import { categoryLabel, tierLabel } from "@/lib/tiers";
import type { Store } from "@/lib/store/types";
import type { ContactWithRelations } from "@/lib/types";

function text(t: string) {
  return { content: [{ type: "text" as const, text: t }] };
}

function errorText(t: string) {
  return { content: [{ type: "text" as const, text: t }], isError: true };
}

function sinceFrom(v: string | undefined): string | undefined {
  if (!v) return undefined;
  const now = new Date();
  if (v === "today") return startOfTodayIso(OWNER_TZ, now);
  if (v === "week") return new Date(now.getTime() - 7 * 86400000).toISOString();
  const t = Date.parse(v);
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
}

export function contactLine(c: ContactWithRelations): string {
  const who = [c.name || "Unnamed", c.role, c.company].filter(Boolean).join(", ");
  const p = c.priority ? `P${c.priority}` : "P?";
  const openMine = c.promises.filter((x) => x.owner === "me" && x.status === "open").length;
  const openTheirs = c.promises.filter((x) => x.owner === "them" && x.status === "open").length;
  const bits = [
    `${p} · ${tierLabel(c.tier)} · ${categoryLabel(c.category)}`,
    c.building ? `builds: ${c.building}` : null,
    c.emailStatus === "sent" ? "follow-up sent" : "no follow-up yet",
    openMine ? `${openMine} open promise(s) from you` : null,
    openTheirs ? `${openTheirs} from them` : null,
  ].filter(Boolean);
  return `- ${who} [id: ${c.id}]\n  ${bits.join(" · ")}`;
}

export function contactCard(c: ContactWithRelations): string {
  const lines = [
    `# ${c.name || "Unnamed"}`,
    [c.role, c.company].filter(Boolean).join(" at ") || null,
    c.email ? `Email: ${c.email}` : null,
    `Category: ${categoryLabel(c.category)} (${tierLabel(c.tier)})${c.priority ? `, priority ${c.priority}` : ""}`,
    c.priorityReason ? `Why: ${c.priorityReason}` : null,
    c.seniority ? `Seniority: ${c.seniority}` : null,
    c.building ? `Building: ${c.building}` : null,
    c.location ? `Based in: ${c.location}` : null,
    c.topics.length ? `Talked about: ${c.topics.join(", ")}` : null,
    `Met: ${formatDateTime(c.metAt)}${c.eventName ? ` at ${c.eventName}` : ""}`,
    c.nextStepType !== "none" || c.nextStepText
      ? `Next step: ${c.nextStepText || c.nextStepType}${c.nextStepDue ? ` (due ${formatDue(c.nextStepDue)})` : ""}`
      : null,
    `Follow-up email: ${c.emailStatus === "sent" ? `sent ${formatDateTime(c.emailSentAt)}` : c.emailStatus}`,
  ].filter(Boolean);

  const mine = c.promises.filter((p) => p.owner === "me");
  const theirs = c.promises.filter((p) => p.owner === "them");
  const fmt = (p: (typeof c.promises)[number]) =>
    `- [${p.status === "done" ? "x" : " "}] ${p.text}${p.due ? ` (due ${formatDue(p.due)})` : ""} [promise id: ${p.id}]`;
  if (mine.length) lines.push("", "Promises you made:", ...mine.map(fmt));
  if (theirs.length) lines.push("", "Promises they made:", ...theirs.map(fmt));
  if (c.transcript) lines.push("", `Recap said together: "${c.transcript}"`);
  if (c.emailBody) lines.push("", "Email sent:", c.emailBody);
  if (c.privateSummary || c.privateNote)
    lines.push("", `Private note (never shared): ${c.privateSummary || c.privateNote}`);
  if (c.notes.length) lines.push("", "Notes:", ...c.notes.map((n) => `- ${n.text}`));
  return lines.join("\n");
}

export function createMcpServer(getStore: () => Promise<Store>): McpServer {
  const server = new McpServer({ name: "who-was-that", version: "1.0.0" });

  server.registerTool(
    "search_contacts",
    {
      title: "Search contacts",
      description:
        "Find people the user met in person, by name, company, topic, what they build or event. Returns a short line per person with priority, tier, category and follow-up status. Use since='today' for today's people.",
      inputSchema: {
        query: z.string().optional().describe("Words to match: name, company, topic, what they build."),
        since: z.string().optional().describe("'today', 'week', or an ISO date."),
        event: z.string().optional().describe("Exact event name, e.g. 'Claude hackathon'."),
        priority: z.number().int().min(1).max(3).optional().describe("Only this priority: 1 is highest."),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query, since, event, priority, limit }) => {
      const store = await getStore();
      const xs = await store.listContacts({
        query: query || undefined,
        since: sinceFrom(since),
        eventName: event || undefined,
        priority: priority as 1 | 2 | 3 | undefined,
        limit: limit ?? 30,
      });
      if (xs.length === 0) return text("No matching contacts.");
      return text(`${xs.length} contact(s), highest priority first:\n${xs.map(contactLine).join("\n")}`);
    },
  );

  server.registerTool(
    "get_contact",
    {
      title: "Get contact",
      description:
        "Read one person's full card: role, company, what they build, topics, promises on both sides with ids and due dates, the follow-up email sent, private notes and next step. Pass an id from search_contacts, or a name.",
      inputSchema: {
        id: z.string().optional(),
        name: z.string().optional().describe("Used when no id is given; the best match wins."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ id, name }) => {
      const store = await getStore();
      let c = id ? await store.getContact(id) : null;
      if (!c && name) c = (await store.listContacts({ query: name, limit: 1 }))[0] || null;
      if (!c) return errorText("Contact not found. Try search_contacts first.");
      return text(contactCard(c));
    },
  );

  server.registerTool(
    "list_promises",
    {
      title: "List promises",
      description:
        "List promises from in-person meetings, soonest due first. owner='me' is what the user promised, owner='them' is what other people promised the user.",
      inputSchema: {
        owner: z.enum(["me", "them", "all"]).optional(),
        status: z.enum(["open", "done", "all"]).optional().describe("Defaults to open."),
        due_before: z.string().optional().describe("YYYY-MM-DD"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ owner, status, due_before }) => {
      const store = await getStore();
      const xs = await store.listPromises({
        owner: owner || "all",
        status: status || "open",
        dueBefore: due_before || undefined,
      });
      if (xs.length === 0) return text("No promises match.");
      const lines = xs.map(
        (p) =>
          `- [${p.status === "done" ? "x" : " "}] ${p.owner === "me" ? "You" : p.contactName || "They"}${
            p.owner === "me" ? ` → ${p.contactName || "someone"}` : ""
          }: ${p.text}${p.due ? ` (due ${formatDue(p.due)})` : ""} [promise id: ${p.id}, contact id: ${p.contactId}]`,
      );
      return text(`${xs.length} promise(s):\n${lines.join("\n")}`);
    },
  );

  server.registerTool(
    "add_note",
    {
      title: "Add note",
      description: "Add a note to a contact, for example what happened in a follow-up or what to bring up next time.",
      inputSchema: {
        contact_id: z.string(),
        text: z.string().min(1).max(2000),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ contact_id, text: noteText }) => {
      const store = await getStore();
      const n = await store.addNote(contact_id, noteText, "note");
      return n ? text(`Note added to contact ${contact_id}.`) : errorText("Contact not found.");
    },
  );

  server.registerTool(
    "mark_done",
    {
      title: "Mark done",
      description:
        "Close a promise (pass promise_id), or record that the user followed up with a contact (pass contact_id).",
      inputSchema: {
        promise_id: z.string().optional(),
        contact_id: z.string().optional(),
        note: z.string().max(500).optional().describe("Optional note about how it was done."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ promise_id, contact_id, note }) => {
      const store = await getStore();
      if (promise_id) {
        const p = await store.updatePromise(promise_id, { status: "done" });
        if (!p) return errorText("Promise not found.");
        if (note) await store.addNote(p.contactId, note, "note");
        return text(`Promise closed: ${p.text}`);
      }
      if (contact_id) {
        const c = await store.getContact(contact_id);
        if (!c) return errorText("Contact not found.");
        await store.updateContact(contact_id, {
          emailStatus: c.emailStatus === "none" || c.emailStatus === "draft" ? "sent" : c.emailStatus,
          emailSentAt: c.emailSentAt || new Date().toISOString(),
        });
        await store.addNote(contact_id, note || "Followed up (marked from Claude).", "note");
        return text(`Marked ${c.name || "contact"} as followed up.`);
      }
      return errorText("Pass promise_id or contact_id.");
    },
  );

  server.registerPrompt(
    "evening_digest",
    {
      title: "Evening digest",
      description: "Who you met today, what you promised, and who to introduce to whom.",
    },
    async () => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text:
              "Use the Who Was That tools. Search today's contacts, then read the top ones. Give me: 1) everyone I met today, highest priority first, one line each; 2) every open promise I made, soonest first; 3) what others promised me; 4) two or three intros I should make between people I met, with one sentence on why. Keep it short.",
          },
        },
      ],
    }),
  );

  return server;
}
