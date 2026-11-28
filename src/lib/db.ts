/**
 * Minimal IndexedDB layer. Local-first: everything lives on this device.
 * Stores are small personal collections, so lists are loaded once at start.
 */

export const DB_NAME = "lifeadmin";
export const DB_VERSION = 1;

export const STORES = [
  "documents",
  "reminders",
  "subscriptions",
  "bills",
  "warranties",
  "vault",
  "blobs",
  "kv",
] as const;

export type StoreName = (typeof STORES)[number];

export interface StoredBlob {
  id: string;
  blob: Blob;
  encrypted: boolean;
  mime: string;
  createdAt: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: "id" });
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open local database"));
    req.onblocked = () => reject(new Error("Local database is blocked by another window"));
  });
  return dbPromise;
}

function tx<T>(
  store: StoreName,
  mode: IDBTransactionMode,
  run: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(store, mode);
        const request = run(transaction.objectStore(store));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("Local database error"));
      }),
  );
}

/** One transaction across several stores: every write lands, or none does. */
export function writeTx(stores: StoreName[], run: (transaction: IDBTransaction) => void): Promise<void> {
  return openDB().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(stores, "readwrite");
        let failure: unknown = null;
        // Report the error that caused the rollback, not the transaction's generic abort error.
        const fail = (error: unknown) => reject(failure ?? error ?? new Error("Nothing was written."));
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => fail(transaction.error);
        transaction.onabort = () => fail(transaction.error);
        try {
          run(transaction);
        } catch (error) {
          failure = error;
          try {
            transaction.abort();
          } catch {
            // Already aborted or committed; the failure below is still the real one.
          }
        }
      }),
  );
}

export async function readAll<T>(store: StoreName): Promise<T[]> {
  const rows = await tx<T[]>(store, "readonly", (s) => s.getAll() as IDBRequest<T[]>);
  return rows ?? [];
}

export function putRecord<T extends { id: string }>(store: StoreName, value: T): Promise<IDBValidKey> {
  return tx(store, "readwrite", (s) => s.put(value));
}

export function deleteRecord(store: StoreName, id: string): Promise<undefined> {
  return tx(store, "readwrite", (s) => s.delete(id));
}

export function getRecord<T>(store: StoreName, id: string): Promise<T | undefined> {
  return tx<T | undefined>(store, "readonly", (s) => s.get(id) as IDBRequest<T | undefined>);
}

export function clearStore(store: StoreName): Promise<undefined> {
  return tx(store, "readwrite", (s) => s.clear());
}

interface KVRow<T> {
  id: string;
  value: T;
}

export async function kvGet<T>(key: string, fallback: T): Promise<T> {
  const row = await getRecord<KVRow<T>>("kv", key);
  return row ? row.value : fallback;
}

export function kvSet<T>(key: string, value: T): Promise<IDBValidKey> {
  return putRecord("kv", { id: key, value });
}

export async function clearAll(): Promise<void> {
  for (const store of STORES) {
    await clearStore(store);
  }
}

/** Approximate storage footprint, shown in Settings (no data leaves the device). */
export async function storageEstimate(): Promise<{ usage: number; quota: number }> {
  if (navigator.storage?.estimate) {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate();
    return { usage, quota };
  }
  return { usage: 0, quota: 0 };
}
