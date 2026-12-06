// "Save to Contacts" for the owner: the contact as a vCard with the photo inside.
// Served as text/vcard inline, which iPhone Safari opens as a contact sheet
// ("Create New Contact" / "Add to Existing Contact") without leaving the page.

import { isOwner } from "@/lib/auth";
import { OWNER_TZ } from "@/lib/dates";
import { fail } from "@/lib/http";
import { getPhotoStore, jpegFromDataUrl, photoPathFor } from "@/lib/photos";
import { getStore } from "@/lib/store";
import { buildVCard, vcardFileName } from "@/lib/vcard";

export async function GET(req: Request, ctx: RouteContext<"/api/contacts/[id]/vcard">) {
  if (!isOwner(req)) return fail(401, "Unlock as the owner.");
  const { id } = await ctx.params;
  const c = await (await getStore()).getContact(id);
  if (!c) return fail(404, "Not found.");

  // The full-size photo when there is one, else the small thumbnail from the card.
  let photo: Uint8Array | null = null;
  if (c.selfiePath || c.selfieThumb) {
    photo = await getPhotoStore()
      .get(c.selfiePath || photoPathFor(id))
      .catch(() => null);
    if (!photo) photo = jpegFromDataUrl(c.selfieThumb);
  }

  const body = buildVCard(c, {
    photoJpegBase64: photo ? Buffer.from(photo).toString("base64") : null,
    timeZone: OWNER_TZ,
  });
  const file = vcardFileName(c);
  const ascii = file.replace(/[^\x20-\x7e]/g, "_");
  return new Response(body, {
    headers: {
      "Content-Type": "text/vcard; charset=utf-8",
      "Content-Disposition": `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
