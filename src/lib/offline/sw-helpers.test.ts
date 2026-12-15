import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { assetUrls, pickEvictions } = require(
  path.resolve(__dirname, '../../../public/sw-helpers.js'),
) as {
  assetUrls: (html: string) => string[];
  pickEvictions: (keys: string[], protectedKeys: Set<string>, maxEntries: number) => string[];
};

describe('assetUrls', () => {
  it('finds the static files that a page names, also inside the inline RSC data', () => {
    const html = `<script src="/_next/static/chunks/a.js"></script>
      <link href="/_next/static/css/b.css" rel="stylesheet">
      <script>self.__next_f.push([1,"9:[\\"/_next/static/chunks/c.js\\"]"])</script>`;
    expect(assetUrls(html)).toEqual([
      '/_next/static/chunks/a.js',
      '/_next/static/css/b.css',
      '/_next/static/chunks/c.js',
    ]);
  });
});

describe('pickEvictions', () => {
  const keys = ['old-shared', 'old-unused', 'mid-unused', 'new-1', 'new-2'];

  it('removes the oldest files first and stops at the limit', () => {
    expect(pickEvictions(keys, new Set(), 3)).toEqual(['old-shared', 'old-unused']);
  });

  it('never removes a file that a saved page needs, even the oldest one', () => {
    const needed = new Set(['old-shared']);
    const evicted = pickEvictions(keys, needed, 3);
    expect(evicted).toEqual(['old-unused', 'mid-unused']);
    expect(evicted).not.toContain('old-shared');
  });

  it('stays above the limit when saved pages need every file', () => {
    expect(pickEvictions(keys, new Set(keys), 2)).toEqual([]);
  });

  it('removes nothing under the limit', () => {
    expect(pickEvictions(keys, new Set(), 10)).toEqual([]);
  });
});
