import {
  openOfflineDb,
  requestToPromise,
  SNAPSHOT_STORE,
  QUEUE_STORE,
  transactionDone,
} from './idb';

export type SnapshotKind =
  | 'lesson'
  | 'lesson-simplified'
  | 'collection'
  | 'collection-lessons'
  | 'collections'
  | 'groups'
  | 'known-words';

/** `id` is the lesson or collection id, or the language code for per-language lists. */
export interface SnapshotKey {
  tenant: string;
  kind: SnapshotKind;
  id: string;
}

interface SnapshotRecord<T = unknown> {
  key: string;
  tenant: string;
  kind: SnapshotKind;
  id: string;
  savedAt: number;
  value: T;
}

export const MAX_LESSON_SNAPSHOTS = 200;

function recordKey(key: SnapshotKey): string {
  return JSON.stringify([key.tenant, key.kind, key.id]);
}

export async function saveSnapshot<T>(key: SnapshotKey, value: T): Promise<void> {
  const db = await openOfflineDb();
  const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
  const store = tx.objectStore(SNAPSHOT_STORE);
  const record: SnapshotRecord<T> = {
    key: recordKey(key),
    tenant: key.tenant,
    kind: key.kind,
    id: key.id,
    savedAt: Date.now(),
    value,
  };
  store.put(record);
  await transactionDone(tx);
  if (key.kind === 'lesson' || key.kind === 'lesson-simplified') {
    await pruneSnapshots(key.tenant, key.kind, MAX_LESSON_SNAPSHOTS);
  }
}

export async function loadSnapshot<T>(key: SnapshotKey): Promise<T | undefined> {
  const db = await openOfflineDb();
  const tx = db.transaction(SNAPSHOT_STORE, 'readonly');
  const record = (await requestToPromise(tx.objectStore(SNAPSHOT_STORE).get(recordKey(key)))) as
    | SnapshotRecord<T>
    | undefined;
  return record?.value;
}

export async function deleteSnapshot(key: SnapshotKey): Promise<void> {
  const db = await openOfflineDb();
  const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
  tx.objectStore(SNAPSHOT_STORE).delete(recordKey(key));
  await transactionDone(tx);
}

/** Apply `patch` to a stored known-word map in one transaction. No-op when none is stored. */
export async function patchKnownWordsSnapshot(
  tenant: string,
  language: string,
  patch: Record<string, string>,
): Promise<void> {
  const db = await openOfflineDb();
  const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
  const store = tx.objectStore(SNAPSHOT_STORE);
  const key = recordKey({ tenant, kind: 'known-words', id: language });
  const record = (await requestToPromise(store.get(key))) as
    | SnapshotRecord<Record<string, string>>
    | undefined;
  if (record) {
    store.put({ ...record, savedAt: Date.now(), value: { ...record.value, ...patch } });
  }
  await transactionDone(tx);
}

async function pruneSnapshots(tenant: string, kind: SnapshotKind, keep: number): Promise<void> {
  const db = await openOfflineDb();
  const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
  const index = tx.objectStore(SNAPSHOT_STORE).index('tenantKind');
  const count = await requestToPromise(index.count([tenant, kind]));
  if (count > keep) {
    const records = (await requestToPromise(index.getAll([tenant, kind]))) as SnapshotRecord[];
    records.sort((a, b) => a.savedAt - b.savedAt);
    const store = tx.objectStore(SNAPSHOT_STORE);
    for (const record of records.slice(0, count - keep)) store.delete(record.key);
  }
  await transactionDone(tx);
}

async function deleteByTenant(storeName: string, tenant: string): Promise<void> {
  const db = await openOfflineDb();
  const tx = db.transaction(storeName, 'readwrite');
  const keys = await requestToPromise(tx.objectStore(storeName).index('tenant').getAllKeys(tenant));
  for (const key of keys) tx.objectStore(storeName).delete(key);
  await transactionDone(tx);
}

/** Delete every on-device row of one account: its saved copies and its unsent queue. */
export async function clearTenantOfflineData(tenant: string): Promise<void> {
  await deleteByTenant(SNAPSHOT_STORE, tenant);
  await deleteByTenant(QUEUE_STORE, tenant);
}

/**
 * Delete the saved copies of every account except `tenant`. Queued changes of
 * other accounts stay, so a later sign-in of that account can still send them.
 */
export async function clearOtherTenantSnapshots(tenant: string): Promise<void> {
  const db = await openOfflineDb();
  const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
  const store = tx.objectStore(SNAPSHOT_STORE);
  const records = (await requestToPromise(store.getAll())) as SnapshotRecord[];
  for (const record of records) {
    if (record.tenant !== tenant) store.delete(record.key);
  }
  await transactionDone(tx);
}
