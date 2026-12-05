import { isOwner } from "@/lib/auth";
import { fail, json, readJson, str } from "@/lib/http";
import { getStore } from "@/lib/store";

export async function POST(req: Request, ctx: RouteContext<"/api/contacts/[id]/notes">) {
  if (!isOwner(req)) return fail(401, "Unlock as the owner.");
  const { id } = await ctx.params;
  const body = await readJson<{ text?: unknown; kind?: unknown }>(req, 20_000);
  const text = str(body?.text, 2000).trim();
  if (!text) return fail(400, "Empty note.");
  const note = await (await getStore()).addNote(id, text, body?.kind === "private" ? "private" : "note");
  return note ? json({ note }) : fail(404, "Contact not found.");
}
