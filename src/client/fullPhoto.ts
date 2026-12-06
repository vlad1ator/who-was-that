"use client";

// Where a contact's full-size selfie lives, from the phone's point of view.
//   Phone-only contacts: IndexedDB under the contact id.
//   Server contacts: Supabase Storage (signed URL from /api/contacts/:id/photo). Until the upload
//   lands, a copy waits in IndexedDB as pending:<id>, so a dropped connection or a page reload
//   never loses the photo, and the viewer can show it in the meantime.

import { api, ApiError } from "@/client/api";
import { dataUrlToBlob } from "@/client/image";
import { deleteLocalPhoto, getLocalPhoto, listPendingUploads, pendingKey, putLocalPhoto } from "@/client/photos";
import type { Contact } from "@/lib/types";

async function tryUpload(id: string, dataUrl: string): Promise<"ok" | "retry" | "drop"> {
  try {
    await api.uploadPhoto(id, dataUrlToBlob(dataUrl));
    return "ok";
  } catch (e) {
    // 404: the contact is gone. 413/415: this photo will never be accepted. Anything else: try later.
    if (e instanceof ApiError && [404, 413, 415].includes(e.status)) return "drop";
    return "retry";
  }
}

/** Keeps the photo on the phone first, then uploads it. Resolves once the local copy is safe. */
export async function savePhotoForServerContact(id: string, dataUrl: string): Promise<void> {
  await putLocalPhoto(pendingKey(id), dataUrl);
  void (async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await tryUpload(id, dataUrl);
      if (r === "retry") {
        await new Promise((res) => setTimeout(res, 1500));
        continue;
      }
      await deleteLocalPhoto(pendingKey(id));
      return;
    }
  })();
}

/** Retries photos that didn't reach the server yet. Called when People opens. */
export async function uploadPendingPhotos(): Promise<number> {
  let done = 0;
  for (const id of await listPendingUploads()) {
    const dataUrl = await getLocalPhoto(pendingKey(id));
    if (!dataUrl) continue;
    const r = await tryUpload(id, dataUrl);
    if (r === "retry") break; // offline: stop, try again next time
    await deleteLocalPhoto(pendingKey(id));
    if (r === "ok") done++;
  }
  return done;
}

/** Moves a phone-only photo to a contact that now exists on the server (after Retry sync). */
export async function promoteLocalPhoto(localKey: string, serverId: string): Promise<void> {
  const dataUrl = await getLocalPhoto(localKey);
  if (!dataUrl) return;
  await savePhotoForServerContact(serverId, dataUrl);
  await deleteLocalPhoto(localKey);
}

/** The full-size photo for the viewer and the vCard, or null (then the thumbnail is all there is). */
export async function loadFullPhoto(c: Pick<Contact, "id">, local: boolean): Promise<string | null> {
  if (local) return getLocalPhoto(c.id);
  const pending = await getLocalPhoto(pendingKey(c.id));
  if (pending) return pending;
  try {
    return (await api.photoUrl(c.id)).url;
  } catch {
    return null;
  }
}

/** Removes the phone's copies when a contact is deleted. */
export async function forgetPhoto(id: string): Promise<void> {
  await Promise.all([deleteLocalPhoto(id), deleteLocalPhoto(pendingKey(id))]);
}
