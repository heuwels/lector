/*
 * Pure helpers for public/sw.js. The worker loads this file with importScripts.
 * Unit tests load it with require (src/lib/offline/sw-helpers.test.ts).
 */
(function (root) {
  function assetUrls(html) {
    const urls = new Set();
    for (const match of html.matchAll(/\/_next\/static\/[^"'\s\\)<>]+/g)) urls.add(match[0]);
    return [...urls];
  }

  /**
   * The keys to delete so that at most `maxEntries` stay. `keys` is in cache
   * order, oldest first. A key in `protectedKeys` is never picked, so the
   * cache can stay above the limit while saved pages need its files.
   */
  function pickEvictions(keys, protectedKeys, maxEntries) {
    const excess = keys.length - maxEntries;
    if (excess <= 0) return [];
    const picked = [];
    for (const key of keys) {
      if (picked.length >= excess) break;
      if (!protectedKeys.has(key)) picked.push(key);
    }
    return picked;
  }

  const api = { assetUrls, pickEvictions };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LectorSw = api;
})(typeof self !== 'undefined' ? self : globalThis);
