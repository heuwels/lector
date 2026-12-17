/**
 * Connection state for the offline banner and the replay loop.
 *
 * `navigator.onLine` alone misses a device on Wi-Fi with no upstream, so a
 * failed API call also counts as offline until the next call gets through.
 */

export const NETWORK_FAILURE_HEADER = 'X-Lector-Network-Failure';

/** True for the synthetic 502 that apiFetch returns when no request reached the API. */
export function isNetworkFailure(res: Response): boolean {
  return res.headers.get(NETWORK_FAILURE_HEADER) === '1';
}

type Listener = () => void;
const listeners = new Set<Listener>();

let apiUnreachable = false;
let browserOffline = typeof navigator !== 'undefined' ? navigator.onLine === false : false;
let watching = false;

function notify(): void {
  for (const listener of listeners) listener();
}

function watchBrowser(): void {
  if (watching || typeof window === 'undefined') return;
  watching = true;
  browserOffline = navigator.onLine === false;
  window.addEventListener('online', () => {
    browserOffline = false;
    apiUnreachable = false;
    notify();
  });
  window.addEventListener('offline', () => {
    browserOffline = true;
    notify();
  });
}

export function isBrowserOffline(): boolean {
  return browserOffline;
}

export function isOffline(): boolean {
  return browserOffline || apiUnreachable;
}

export function subscribeConnection(listener: Listener): () => void {
  watchBrowser();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function reportNetworkFailure(): void {
  if (apiUnreachable) return;
  apiUnreachable = true;
  notify();
}

export function reportNetworkSuccess(): void {
  if (!apiUnreachable) return;
  apiUnreachable = false;
  notify();
}
