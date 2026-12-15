/**
 * The one IndexedDB database that holds Lector's on-device copies.
 *
 * Every record carries a `tenant` (the 'local' selfhost tenant or a cloud user
 * id, see language-cache.ts), so a sign-out can delete exactly one account's
 * rows and a read can never return another account's data.
 */

export const OFFLINE_DB_NAME = 'lector-offline';
const OFFLINE_DB_VERSION = 1;

export const SNAPSHOT_STORE = 'snapshots';
export const QUEUE_STORE = 'queue';

let dbPromise: Promise<IDBDatabase> | null = null;

export function offlineStorageAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

export function openOfflineDb(): Promise<IDBDatabase> {
  if (!offlineStorageAvailable()) {
    return Promise.reject(new Error('IndexedDB is not available'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
        const snapshots = db.createObjectStore(SNAPSHOT_STORE, { keyPath: 'key' });
        snapshots.createIndex('tenant', 'tenant');
        snapshots.createIndex('tenantKind', ['tenant', 'kind']);
      }
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        const queue = db.createObjectStore(QUEUE_STORE, { keyPath: 'seq', autoIncrement: true });
        queue.createIndex('tenant', 'tenant');
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      // Another tab upgrading the schema must not wait on this connection.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('Could not open the offline database'));
    };
    request.onblocked = () => {
      dbPromise = null;
      reject(new Error('The offline database is blocked by another tab'));
    };
  });
  return dbPromise;
}

export function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
  });
}

/** Test hook: drop the cached connection so a test can delete the database. */
export async function closeOfflineDbForTests(): Promise<void> {
  if (!dbPromise) return;
  const db = await dbPromise.catch(() => null);
  db?.close();
  dbPromise = null;
}
