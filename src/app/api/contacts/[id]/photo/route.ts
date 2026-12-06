// Full-size selfie for one contact (owner only).
//   PUT  body = the JPEG bytes (Content-Type: image/jpeg). Saves it and records the path.
//   GET  -> { url }: a short-lived signed URL (or a data URL in demo mode), 404 if there is none.

import { isOwner } from "@/lib/auth";
import { fail, json } from "@/lib/http";
import { getPhotoStore, isJpeg, MAX_PHOTO_BYTES, photoPathFor, SIGNED_URL_TTL_S } from "@/lib/photos";
import { getStore } from "@/lib/store";

export const maxDuration = 30;

export async function PUT(req: Request, ctx: RouteContext<"/api/contacts/[id]/photo">) {
  if (!isOwner(req)) return fail(401, "Unlock as the owner.");
  const { id } = await ctx.params;
  const len = Number(req.headers.get("content-length") || 0);
  if (len > MAX_PHOTO_BYTES) return fail(413, "The photo is too large.");
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await req.arrayBuffer());
  } catch {
    return fail(400, "Couldn't read the photo.");
  }
  if (bytes.length > MAX_PHOTO_BYTES) return fail(413, "The photo is too large.");
  if (!isJpeg(bytes)) return fail(415, "Send the photo as a JPEG.");

  const store = await getStore();
  const contact = await store.getContact(id);
  if (!contact) return fail(404, "Not found.");

  let path: string;
  try {
    path = await getPhotoStore().put(id, bytes);
  } catch (err) {
    console.error("[photo.put]", err);
    return fail(502, err instanceof Error ? err.message : "Photo upload failed.", {
      hint: "Run supabase/schema.sql again in the Supabase SQL Editor (it creates the private selfies bucket).",
    });
  }
  try {
    await store.updateContact(id, { selfiePath: path });
  } catch (err) {
    // The photo is saved under its fixed path, so the viewer still finds it. Only the column is missing.
    console.error("[photo.path]", err);
    return json({ selfiePath: path, warning: "Photo saved. Run supabase/schema.sql again to add the selfie_path column." });
  }
  return json({ selfiePath: path });
}

export async function GET(req: Request, ctx: RouteContext<"/api/contacts/[id]/photo">) {
  if (!isOwner(req)) return fail(401, "Unlock as the owner.");
  const { id } = await ctx.params;
  const contact = await (await getStore()).getContact(id);
  if (!contact) return fail(404, "Not found.");
  // Old contacts have no full-size photo; the fixed path also covers a missing selfie_path column.
  const url = await getPhotoStore()
    .url(contact.selfiePath || photoPathFor(id))
    .catch(() => null);
  if (!url) return fail(404, "No full-size photo for this contact.");
  return json({ url, expiresIn: SIGNED_URL_TTL_S });
}
