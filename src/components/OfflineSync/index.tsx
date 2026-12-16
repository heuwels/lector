'use client';

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { lectorMode } from '@/lib/api-base';
import { sendQueuedOp } from '@/lib/data-layer';
import { activeTenantId } from '@/lib/language-cache';
import {
  discardRejected,
  rejectedItems,
  subscribeQueue,
  type QueueItem,
} from '@/lib/offline/queue';
import { setVerifiedTenant } from '@/lib/offline/session';
import { isOffline, subscribeConnection } from '@/lib/offline/status';
import { startOfflineSync } from '@/lib/offline/sync';

function wordOf(item: QueueItem): string {
  return item.op.type === 'vocab.upsert' ? item.op.entry.text : item.op.text;
}

/**
 * Sends queued word changes when the connection returns, and shows the
 * connection banner. Renders inside the guards, so the account is known.
 */
export default function OfflineSync() {
  const offline = useSyncExternalStore(subscribeConnection, isOffline, () => false);
  const [rejected, setRejected] = useState<QueueItem[]>([]);

  const loadRejected = useCallback(() => {
    const tenant = activeTenantId();
    if (tenant === null) return;
    rejectedItems(tenant)
      .then(setRejected)
      .catch(() => setRejected([]));
  }, []);

  useEffect(() => {
    if (lectorMode() === 'selfhost') setVerifiedTenant('local');
    void navigator.storage?.persist?.().catch(() => false);
    const stop = startOfflineSync(sendQueuedOp);
    const unsubscribe = subscribeQueue(loadRejected);
    loadRejected();
    return () => {
      stop();
      unsubscribe();
    };
  }, [loadRejected]);

  async function dismiss() {
    const tenant = activeTenantId();
    if (tenant !== null) await discardRejected(tenant).catch(() => undefined);
    loadRejected();
  }

  if (!offline && rejected.length === 0) return null;

  return (
    <div className="sticky top-0 z-40 print:hidden" data-testid="offline-status">
      {offline && (
        <div
          role="status"
          className="bg-amber-100 px-4 py-2 text-center text-sm font-semibold text-amber-950 dark:bg-amber-950 dark:text-amber-100"
          data-testid="offline-banner"
        >
          Offline: changes will sync
        </div>
      )}
      {rejected.length > 0 && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-center gap-3 bg-destructive/10 px-4 py-2 text-sm text-foreground"
          data-testid="offline-rejected"
        >
          <span>
            The server did not accept{' '}
            {rejected.length === 1 ? '1 word change' : `${rejected.length} word changes`}:{' '}
            {rejected.map(wordOf).join(', ')}.
          </span>
          <Button size="sm" variant="outline" onClick={dismiss}>
            Dismiss
          </Button>
        </div>
      )}
    </div>
  );
}
