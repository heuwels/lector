import { sendQueuedOp } from '@/lib/data-layer';
import { flushQueue, pendingItems } from './queue';
import { clearTenantOfflineData } from './snapshots';
import { forgetSessionUser, setVerifiedTenant } from './session';
import { isBrowserOffline } from './status';
import { clearLocalDrafts, listLocalDrafts } from '@/lib/journal-local-draft';

const PAGE_CACHE_PREFIX = 'lector-pages-';
const PAGE_ASSETS_CACHE = 'lector-page-assets';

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
  const parts: string[] = [];
  if (pending.length > 0) {
    parts.push(pending.length === 1 ? '1 word change' : `${pending.length} word changes`);
  }
  if (journalPages > 0) {
    parts.push(journalPages === 1 ? '1 journal page' : `${journalPages} journal pages`);
  }
  return window.confirm(
    `${parts.join(' and ')} did not sync. If you sign out, Lector deletes them from this device. Sign out?`,
  );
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
