"use client";

// "Save to Contacts" for contacts kept only on this phone (visitors, or an owner save that
// hasn't synced): the vCard is built here and downloaded, so their details never touch the server.
// Server contacts use /api/contacts/:id/vcard instead (it has the full photo at hand).

import { loadFullPhoto } from "@/client/fullPhoto";
import { buildVCard, vcardFileName } from "@/lib/vcard";
import type { ContactWithRelations } from "@/lib/types";

const JPEG_PREFIX = "data:image/jpeg;base64,";

export async function downloadLocalVCard(c: ContactWithRelations): Promise<void> {
  const full = c.selfieThumb ? await loadFullPhoto(c, true) : null;
  const photo = [full, c.selfieThumb].find((u) => u?.startsWith(JPEG_PREFIX)) ?? null;
  const text = buildVCard(c, { photoJpegBase64: photo ? photo.slice(JPEG_PREFIX.length) : null });
  const url = URL.createObjectURL(new Blob([text], { type: "text/vcard;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = vcardFileName(c);
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
