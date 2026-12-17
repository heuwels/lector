/**
 * Device copy of journal text that the server does not hold yet (#616).
 *
 * The editor writes a copy on every edit and deletes it once the server
 * confirms that exact text. A reload, a closed tab, a lost session or a failed
 * save therefore never loses the words: the next visit to the journal finds
 * the copy and puts it back in the editor.
 *
 * One key per tenant and per page: `lector-journal-draft:<tenant>:<page>`,
 * where <page> is the entry id, or `new:<random>` before the server made the
 * entry. Sign-out deletes the tenant's copies with the other device data.
 */

export const LOCAL_DRAFT_PREFIX = 'lector-journal-draft:';

export interface LocalDraft {
  /** The page key: an entry id, or `new:<random>`. */
  page: string;
  /** The server entry, once there is one. */
  entryId: string | null;
  language: string;
  text: string;
  title: string;
  /** The updatedAt of the server copy this text is based on. */
  baseUpdatedAt: string | null;
  /** When the copy was written, in ms. */
  savedAt: number;
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function keyFor(tenant: string, page: string): string {
  return `${LOCAL_DRAFT_PREFIX}${tenant}:${page}`;
}

export function newPageKey(): string {
  return `new:${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

/** Write the copy. False when the device refuses (private mode, full storage). */
export function writeLocalDraft(tenant: string, draft: LocalDraft): boolean {
  const store = storage();
  if (!store) return false;
  try {
    store.setItem(keyFor(tenant, draft.page), JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function removeLocalDraft(tenant: string, page: string): void {
  try {
    storage()?.removeItem(keyFor(tenant, page));
  } catch {
    /* nothing to do */
  }
}

function isLocalDraft(value: unknown): value is LocalDraft {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.page === 'string' &&
    (v.entryId === null || typeof v.entryId === 'string') &&
    typeof v.language === 'string' &&
    typeof v.text === 'string' &&
    typeof v.title === 'string' &&
    (v.baseUpdatedAt === null || typeof v.baseUpdatedAt === 'string') &&
    typeof v.savedAt === 'number'
  );
}

/** Every copy of this tenant, newest first. */
export function listLocalDrafts(tenant: string): LocalDraft[] {
  const store = storage();
  if (!store) return [];
  const prefix = `${LOCAL_DRAFT_PREFIX}${tenant}:`;
  const drafts: LocalDraft[] = [];
  try {
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (!key || !key.startsWith(prefix)) continue;
      try {
        const value = JSON.parse(store.getItem(key) ?? 'null');
        if (isLocalDraft(value)) drafts.push(value);
      } catch {
        /* skip a copy that cannot be read */
      }
    }
  } catch {
    return [];
  }
  return drafts.sort((a, b) => b.savedAt - a.savedAt);
}

/** Delete every copy of this tenant (sign-out). */
export function clearLocalDrafts(tenant: string): void {
  const store = storage();
  if (!store) return;
  const prefix = `${LOCAL_DRAFT_PREFIX}${tenant}:`;
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key && key.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) store.removeItem(key);
  } catch {
    /* nothing to do */
  }
}
