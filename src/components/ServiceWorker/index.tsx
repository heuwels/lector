'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

const enabled = process.env.NODE_ENV === 'production';
// A new build id gives a new worker URL, so each deploy installs a new worker (public/sw.js).
const buildId = `${process.env.NEXT_PUBLIC_GIT_COMMIT ?? ''}-${process.env.NEXT_PUBLIC_BUILD_TIME ?? ''}`;

function supported(): boolean {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
}

export default function ServiceWorker() {
  const pathname = usePathname();

  useEffect(() => {
    if (!supported()) return;
    if (!enabled) {
      // A worker left by a production build on the same origin would serve stale dev pages.
      void navigator.serviceWorker
        .getRegistrations()
        .then((registrations) => Promise.all(registrations.map((r) => r.unregister())))
        .catch(() => undefined);
      return;
    }
    navigator.serviceWorker
      .register(`/sw.js?v=${encodeURIComponent(buildId)}`, { scope: '/', updateViaCache: 'none' })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!enabled || !supported()) return;
    let cancelled = false;
    void navigator.serviceWorker.ready.then((registration) => {
      if (cancelled) return;
      const assets = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
        .filter((name) => name.startsWith(`${window.location.origin}/_next/static/`));
      registration.active?.postMessage({
        type: 'cache-page',
        url: `${window.location.pathname}${window.location.search}`,
        assets,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  return null;
}
