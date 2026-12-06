// Full-size selfies (about 1200 px JPEG), one per contact. Server-side only.
// Supabase mode: a private Storage bucket; the phone gets short-lived signed URLs.
// Demo mode: kept in server memory next to the memory store, served as data URLs.
// The 320 px thumbnail stays on the contact row for lists; this is only for the photo viewer
// and the vCard.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { storeLive } from "@/lib/env";

export const PHOTO_BUCKET = process.env.SUPABASE_PHOTO_BUCKET || "selfies";
/** Largest upload we accept. A 1200 px JPEG at quality 0.82 is usually 150 to 400 KB. */
export const MAX_PHOTO_BYTES = 3_000_000;
/** Signed URLs live long enough to open the viewer and zoom around, not much longer. */
export const SIGNED_URL_TTL_S = 60 * 60;

export interface PhotoStore {
  readonly kind: "supabase" | "memory";
  /** Saves (or replaces) the photo and returns its storage path. */
  put(contactId: string, jpeg: Uint8Array): Promise<string>;
  /** A URL the phone can load directly, or null if there is no such photo. */
  url(path: string): Promise<string | null>;
  get(path: string): Promise<Uint8Array | null>;
  remove(path: string): Promise<void>;
}

/** One object per contact, so a retake replaces the old photo and delete knows where to look. */
export function photoPathFor(contactId: string): string {
  return `${contactId.replace(/[^A-Za-z0-9_-]/g, "")}.jpg`;
}

export function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/** "data:image/jpeg;base64,..." to bytes. Returns null for anything that isn't a base64 JPEG data URL. */
export function jpegFromDataUrl(dataUrl: string | null | undefined): Uint8Array | null {
  const m = /^data:image\/jpe?g;base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl || "");
  if (!m) return null;
  const bytes = new Uint8Array(Buffer.from(m[1], "base64"));
  return isJpeg(bytes) ? bytes : null;
}

export class MemoryPhotoStore implements PhotoStore {
  readonly kind = "memory" as const;
  private photos = new Map<string, Uint8Array>();

  async put(contactId: string, jpeg: Uint8Array) {
    const path = photoPathFor(contactId);
    this.photos.set(path, jpeg);
    return path;
  }
  async url(path: string) {
    const b = this.photos.get(path);
    return b ? `data:image/jpeg;base64,${Buffer.from(b).toString("base64")}` : null;
  }
  async get(path: string) {
    return this.photos.get(path) ?? null;
  }
  async remove(path: string) {
    this.photos.delete(path);
  }
}

export class SupabasePhotoStore implements PhotoStore {
  readonly kind = "supabase" as const;
  private db: SupabaseClient;

  constructor(url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!, key = process.env.SUPABASE_SERVICE_ROLE_KEY!) {
    this.db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  private bucket() {
    return this.db.storage.from(PHOTO_BUCKET);
  }

  async put(contactId: string, jpeg: Uint8Array) {
    const path = photoPathFor(contactId);
    const upload = () => this.bucket().upload(path, jpeg, { contentType: "image/jpeg", upsert: true, cacheControl: "3600" });
    let { error } = await upload();
    if (error && /bucket not found|not found/i.test(error.message)) {
      // The SQL step was skipped: make the private bucket ourselves (the secret key may), then retry once.
      await this.db.storage
        .createBucket(PHOTO_BUCKET, { public: false, fileSizeLimit: MAX_PHOTO_BYTES, allowedMimeTypes: ["image/jpeg"] })
        .catch(() => undefined);
      ({ error } = await upload());
    }
    if (error) throw new Error(`Photo upload failed: ${error.message}`);
    return path;
  }

  async url(path: string) {
    const { data, error } = await this.bucket().createSignedUrl(path, SIGNED_URL_TTL_S);
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  }

  async get(path: string) {
    const { data, error } = await this.bucket().download(path);
    if (error || !data) return null;
    return new Uint8Array(await data.arrayBuffer());
  }

  async remove(path: string) {
    await this.bucket().remove([path]);
  }
}

const g = globalThis as unknown as { __wwtPhotos?: PhotoStore };

export function getPhotoStore(): PhotoStore {
  if (!g.__wwtPhotos) g.__wwtPhotos = storeLive() ? new SupabasePhotoStore() : new MemoryPhotoStore();
  return g.__wwtPhotos;
}

/** For tests. */
export function _setPhotoStore(s: PhotoStore | undefined) {
  g.__wwtPhotos = s;
}
