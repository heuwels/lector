import { confirmDialog } from '@/lib/confirm';
import { sendQueuedOp } from '@/lib/data-layer';
import { flushQueue, pendingItems } from './queue';
import { clearTenantOfflineData } from './snapshots';
import { forgetSessionUser, setVerifiedTenant } from './session';
import { isBrowserOffline } from './status';
import { clearLocalDrafts, listLocalDrafts } from '@/lib/journal-local-draft';
import { getTranslator } from '@/i18n/translator';

const PAGE_CACHE_PREFIX = 'lector-pages-';
const PAGE_ASSETS_CACHE = 'lector-page-assets';

/** The question before sign-out when changes stay on the device only. */
export function unsyncedWarning(words: number, pages: number): string {
  const t = getTranslator('shared.signOut');
  if (pages === 0) return t('unsyncedWords', { words });
  if (words === 0) return t('unsyncedPages', { pages });
  return t('unsyncedWordsAndPages', { words, pages });
}

/**
 * Try to send the account's queued changes before sign-out. Returns false when
 * changes stay unsent and the learner cancels, so the caller keeps the session.
 */
export async function confirmSignOut(tenant: string | null): Promise<boolean> {
  if (tenant === null) return true;
  let pending = await pendingItems(tenant).catch(() => []);
  if (pending.length > 0 && !isBrowserOffline()) {
    await flushQueue(tenant, sendQueuedOp).catch(() => undefined);
    pending = await pendingItems(tenant).catch(() => []);
  }
  const journalPages = listLocalDrafts(tenant).length;
  if (pending.length === 0 && journalPages === 0) return true;
  return confirmDialog({
    message: unsyncedWarning(pending.length, journalPages),
    confirmLabel: getTranslator('nav.account')('signOut'),
  });
}

/** Remove everything this account left on the device: saved data, queue, and cached pages. */
export async function clearDeviceDataForSignOut(tenant: string | null): Promise<void> {
  forgetSessionUser();
  setVerifiedTenant(null);
  if (tenant !== null) {
    await clearTenantOfflineData(tenant).catch(() => undefined);
    clearLocalDrafts(tenant);
  }
  if (typeof caches !== 'undefined') {
    const names = await caches.keys().catch(() => [] as string[]);
    await Promise.all(
      names
        .filter((name) => name.startsWith(PAGE_CACHE_PREFIX) || name === PAGE_ASSETS_CACHE)
        .map((name) => caches.delete(name)),
    ).catch(() => undefined);
  }
}
