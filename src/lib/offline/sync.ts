import { flushQueue, subscribeQueue, type QueuedOp, type SendOutcome } from './queue';
import { isBrowserOffline, isOffline, subscribeConnection } from './status';
import { getVerifiedTenant } from './session';

export const FIRST_RETRY_DELAY_MS = 5_000;
export const MAX_RETRY_DELAY_MS = 5 * 60_000;

type Sender = (op: QueuedOp) => Promise<SendOutcome>;

let trigger: (() => void) | null = null;

/** Ask the running replay loop to send the queue now. No-op before startOfflineSync. */
export function requestOfflineSync(): void {
  trigger?.();
}

/**
 * Replay the verified tenant's queue on start, on reconnect, when the tab
 * becomes visible, and after each new change. A replay that stops on a
 * retryable item tries again after 5 s, doubling up to 5 min.
 */
export function startOfflineSync(send: Sender): () => void {
  let stopped = false;
  let running = false;
  let again = false;
  let delay = FIRST_RETRY_DELAY_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function scheduleRetry(): void {
    clearTimeout(timer);
    timer = setTimeout(() => void run(), delay);
    delay = Math.min(delay * 2, MAX_RETRY_DELAY_MS);
  }

  async function run(): Promise<void> {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    const tenant = getVerifiedTenant();
    if (tenant === null) return;
    if (isBrowserOffline()) return;

    running = true;
    clearTimeout(timer);
    try {
      const result = await flushQueue(tenant, send);
      if (result.retryReason) scheduleRetry();
      else delay = FIRST_RETRY_DELAY_MS;
    } catch {
      scheduleRetry();
    } finally {
      running = false;
      if (again && !stopped) {
        again = false;
        void run();
      }
    }
  }

  const fire = () => void run();
  const hasDocument = typeof document !== 'undefined';
  const onVisible = () => {
    if (document.visibilityState === 'visible') fire();
  };
  const unsubscribeQueue = subscribeQueue((change) => {
    if (change === 'enqueue') fire();
  });
  let wasOffline = isOffline();
  const unsubscribeConnection = subscribeConnection(() => {
    const offline = isOffline();
    if (wasOffline && !offline) {
      delay = FIRST_RETRY_DELAY_MS;
      fire();
    }
    wasOffline = offline;
  });
  if (hasDocument) document.addEventListener('visibilitychange', onVisible);
  trigger = fire;
  fire();

  return () => {
    stopped = true;
    clearTimeout(timer);
    unsubscribeQueue();
    unsubscribeConnection();
    if (hasDocument) document.removeEventListener('visibilitychange', onVisible);
    if (trigger === fire) trigger = null;
  };
}
