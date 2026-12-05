import { isOwner } from "@/lib/auth";
import { fail, json, readJson } from "@/lib/http";
import { getStore } from "@/lib/store";

export async function PATCH(req: Request, ctx: RouteContext<"/api/promises/[id]">) {
  if (!isOwner(req)) return fail(401, "Unlock as the owner.");
  const { id } = await ctx.params;
  const body = await readJson<{ status?: unknown }>(req, 5_000);
  const status = body?.status === "done" ? "done" : body?.status === "open" ? "open" : null;
  if (!status) return fail(400, "Status must be open or done.");
  const p = await (await getStore()).updatePromise(id, { status });
  return p ? json({ promise: p }) : fail(404, "Not found.");
}
