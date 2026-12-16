/*
 * Lector service worker: keeps the app shell on the device so that a page the
 * learner opened loads again with no connection. It never touches API calls.
 * Lesson and word data live in IndexedDB (src/lib/offline/), keyed by account.
 *
 * Update strategy:
 * - The page registers /sw.js?v=<build id>. Each deploy has a new URL, so the
 *   browser installs a new worker and activates it at once.
 * - Page HTML is network first. An online learner always gets the HTML of the
 *   current deploy, and that HTML names the current hashed chunks.
 * - /_next/static/ files are content hashed. They are cache first, in one cache
 *   that all versions share, so an open tab of the old deploy keeps its chunks.
 * - Saved pages are fetched again from the new deploy at install. A page that
 *   fails keeps its old copy, and its old chunks are still in the shared cache.
 */

importScripts('/sw-helpers.js');
const { assetUrls, pickEvictions } = self.LectorSw;

const VERSION = new URL(self.location.href).searchParams.get('v') || 'unversioned';
const PAGE_CACHE_PREFIX = 'lector-pages-';
const PAGE_CACHE = `${PAGE_CACHE_PREFIX}${VERSION}`;
const STATIC_CACHE = 'lector-static';
// Per saved page: the /_next/static/ files that the page loaded, as JSON.
const PAGE_ASSETS_CACHE = 'lector-page-assets';
const MAX_PAGES = 150;
const MAX_STATIC_ENTRIES = 600;
const NAVIGATION_TIMEOUT_MS = 4000;
const SHELL_URLS = ['/', '/__env.js', '/manifest.webmanifest', '/icons/icon-192.png'];
const PASSTHROUGH_PREFIXES = ['/api/', '/a/', '/_next/webpack-hmr'];

function absolute(url) {
  const parsed = new URL(url, self.location.origin);
  parsed.hash = '';
  return parsed;
}

function cacheable(url) {
  return (
    url.origin === self.location.origin &&
    url.pathname !== '/sw.js' &&
    !PASSTHROUGH_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))
  );
}

function isHtml(response) {
  return (response.headers.get('content-type') || '').includes('text/html');
}

async function trimCache(cache, maxEntries) {
  const keys = await cache.keys();
  const excess = keys.length - maxEntries;
  for (let i = 0; i < excess; i += 1) await cache.delete(keys[i]);
}

/** The static files that a saved page names in its HTML or loaded while it was open. */
async function protectedAssets() {
  const keep = new Set();
  const lists = await caches.open(PAGE_ASSETS_CACHE);
  for (const name of await caches.keys()) {
    if (!name.startsWith(PAGE_CACHE_PREFIX)) continue;
    const pages = await caches.open(name);
    for (const request of await pages.keys()) {
      const page = await pages.match(request);
      if (page && isHtml(page)) {
        for (const url of assetUrls(await page.text())) keep.add(absolute(url).href);
      }
      const list = await lists.match(request.url);
      if (list) for (const url of await list.json()) keep.add(absolute(url).href);
    }
  }
  return keep;
}

async function trimStatic(cache) {
  const keys = (await cache.keys()).map((request) => request.url);
  if (keys.length <= MAX_STATIC_ENTRIES) return;
  const evict = pickEvictions(keys, await protectedAssets(), MAX_STATIC_ENTRIES);
  for (const key of evict) await cache.delete(key);
}

async function cacheAssets(urls) {
  const cache = await caches.open(STATIC_CACHE);
  await Promise.allSettled(
    urls.map(async (url) => {
      const target = absolute(url);
      if (!cacheable(target) || !target.pathname.startsWith('/_next/static/')) return;
      if (await cache.match(target.href)) return;
      const response = await fetch(target.href);
      if (response.ok) await cache.put(target.href, response);
    }),
  );
  await trimStatic(cache);
}

async function storePage(cache, href, response) {
  if (!response.ok || response.redirected || response.type !== 'basic') return false;
  if (isHtml(response)) await cacheAssets(assetUrls(await response.clone().text()));
  await cache.delete(href);
  await cache.put(href, response);
  await trimCache(cache, MAX_PAGES);
  return true;
}

async function cachePage(url, cache) {
  const target = absolute(url);
  if (!cacheable(target)) return false;
  const response = await fetch(target.href, { credentials: 'same-origin', cache: 'no-cache' });
  return storePage(cache, target.href, response);
}

async function previousPages() {
  const names = await caches.keys();
  const pages = [];
  for (const name of names) {
    if (!name.startsWith(PAGE_CACHE_PREFIX) || name === PAGE_CACHE) continue;
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      pages.push({ href: request.url, old: cache });
    }
  }
  return pages;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(PAGE_CACHE);
      await Promise.allSettled(SHELL_URLS.map((url) => cachePage(url, cache)));
      const carried = (await previousPages()).slice(-MAX_PAGES);
      await Promise.allSettled(
        carried.map(async ({ href, old }) => {
          const fresh = await cachePage(href, cache).catch(() => false);
          if (fresh) return;
          const copy = await old.match(href);
          if (copy) await cache.put(href, copy);
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith(PAGE_CACHE_PREFIX) && name !== PAGE_CACHE)
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type !== 'cache-page' || typeof data.url !== 'string') return;
  const assets = Array.isArray(data.assets) ? data.assets.filter((u) => typeof u === 'string') : [];
  event.waitUntil(
    (async () => {
      const cache = await caches.open(PAGE_CACHE);
      const href = absolute(data.url).href;
      const lists = await caches.open(PAGE_ASSETS_CACHE);
      await lists.put(
        href,
        new Response(JSON.stringify(assets), { headers: { 'Content-Type': 'application/json' } }),
      );
      await Promise.allSettled([cachePage(data.url, cache), cacheAssets(assets)]);
    })(),
  );
});

function offlinePage() {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Lector: offline</title>
<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;line-height:1.5;color:#27272a;background:#fafafa}
@media (prefers-color-scheme:dark){body{color:#e4e4e7;background:#18181b}a{color:#fbbf24}}</style></head>
<body><h1>You are offline</h1>
<p>This page is not saved on this device.</p>
<p>Lector keeps each page that you open while you have a connection. Open a saved lesson, or connect again.</p>
<p><a href="/">Go to the library</a></p></body></html>`;
  return new Response(html, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

async function matchPage(cache, href) {
  return (
    (await cache.match(href, { ignoreVary: true })) ||
    (await cache.match(href, { ignoreVary: true, ignoreSearch: true }))
  );
}

async function handleNavigation(event) {
  const href = absolute(event.request.url).href;
  const cache = await caches.open(PAGE_CACHE);
  const network = fetch(event.request).then((response) => {
    const stored = storePage(cache, href, response.clone()).catch(() => false);
    try {
      event.waitUntil(stored);
    } catch {
      // The response went out from the cache first. The store still runs.
    }
    return response;
  });
  network.catch(() => undefined);
  const timeout = new Promise((resolve) => setTimeout(resolve, NAVIGATION_TIMEOUT_MS, null));

  try {
    const first = await Promise.race([network, timeout]);
    if (first) return first;
    const cached = await matchPage(cache, href);
    return cached || (await network);
  } catch {
    return (await matchPage(cache, href)) || offlinePage();
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request, { ignoreVary: true });
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
  }
  return response;
}

async function networkFirst(request) {
  const cache = await caches.open(PAGE_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request, { ignoreVary: true, ignoreSearch: true });
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (!cacheable(url)) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(event));
    return;
  }
  if (request.headers.get('RSC') === '1' || url.searchParams.has('_rsc')) return;
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (url.pathname.startsWith('/_next/')) return;
  if (
    url.pathname === '/__env.js' ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname.startsWith('/icons/') ||
    /^\/(icon\.svg|apple-icon\.png|favicon\.ico|logo\.svg)$/.test(url.pathname)
  ) {
    event.respondWith(networkFirst(request));
  }
});
