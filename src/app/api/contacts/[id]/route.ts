import { isOwner } from "@/lib/auth";
import { contactPatchFromBody, promisesFromBody } from "@/lib/contactInput";
import { fail, json, readJson } from "@/lib/http";
import { getPhotoStore, photoPathFor } from "@/lib/photos";
import { getStore } from "@/lib/store";

export async function GET(req: Request, ctx: RouteContext<"/api/contacts/[id]">) {
  if (!isOwner(req)) return fail(401, "Unlock as the owner.");
  const { id } = await ctx.params;
  const c = await (await getStore()).getContact(id);
  return c ? json({ contact: c }) : fail(404, "Not found.");
}

export async function PATCH(req: Request, ctx: RouteContext<"/api/contacts/[id]">) {
  if (!isOwner(req)) return fail(401, "Unlock as the owner.");
  const { id } = await ctx.params;
  const body = await readJson<{ contact?: Record<string, unknown>; addPromises?: unknown }>(req, 400_000);
  if (!body) return fail(400, "Bad request.");
  const store = await getStore();
  try {
    let c = await store.updateContact(id, contactPatchFromBody(body.contact));
    if (!c) return fail(404, "Not found.");
    const extra = promisesFromBody(body.addPromises);
    if (extra.length) {
      await store.addPromises(id, extra);
      c = await store.getContact(id);
    }
    return json({ contact: c });
  } catch (err) {
    console.error("[contacts.update]", err);
    return fail(502, err instanceof Error ? err.message : "Update failed.");
  }
}

export async function DELETE(req: Request, ctx: RouteContext<"/api/contacts/[id]">) {
  if (!isOwner(req)) return fail(401, "Unlock as the owner.");
  const { id } = await ctx.params;
  const store = await getStore();
  const c = await store.getContact(id);
  const ok = await store.deleteContact(id);
  if (ok) {
    // Best effort: a leftover photo is private and harmless, a failed delete shouldn't block this one.
    await getPhotoStore()
      .remove(c?.selfiePath || photoPathFor(id))
      .catch((err) => console.error("[photo.remove]", err));
  }
  return ok ? json({ deleted: true }) : fail(404, "Not found.");
}
