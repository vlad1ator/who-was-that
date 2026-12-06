"use client";

// Full-size selfies on this phone, in IndexedDB (localStorage is far too small for photos).
// Keys:
//   <local contact id>      contacts kept only on the phone (visitors, or an owner save that failed)
//   pending:<server id>     an owner photo waiting to upload; kept until the server has it
// Values are JPEG data URLs. Every call is wrapped: private mode or a full disk just means no photo.

const DB_NAME = "wwt";
const STORE = "photos";
const PENDING = "pending:";

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("No IndexedDB"));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("IndexedDB blocked"));
  }).catch((e) => {
    dbPromise = null;
    throw e;
  });
  return dbPromise;
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = run(t.objectStore(STORE));
    t.oncomplete = () => resolve(req.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export async function putLocalPhoto(key: string, dataUrl: string): Promise<boolean> {
  try {
    await tx("readwrite", (s) => s.put(dataUrl, key));
    return true;
  } catch {
    return false;
  }
}

export async function getLocalPhoto(key: string): Promise<string | null> {
  try {
    const v = await tx<unknown>("readonly", (s) => s.get(key));
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}

export async function deleteLocalPhoto(key: string): Promise<void> {
  try {
    await tx("readwrite", (s) => s.delete(key));
  } catch {
    /* nothing to delete */
  }
}

export async function clearLocalPhotos(): Promise<void> {
  try {
    await tx("readwrite", (s) => s.clear());
  } catch {
    /* ignore */
  }
}

export const pendingKey = (serverId: string) => `${PENDING}${serverId}`;

export async function listPendingUploads(): Promise<string[]> {
  try {
    const keys = await tx<IDBValidKey[]>("readonly", (s) => s.getAllKeys());
    return keys.filter((k): k is string => typeof k === "string" && k.startsWith(PENDING)).map((k) => k.slice(PENDING.length));
  } catch {
    return [];
  }
}
