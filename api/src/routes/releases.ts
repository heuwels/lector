import { Hono } from 'hono';

/**
 * Release notes for the "What's new" dialog, and the latest release for the
 * update notice in self-host.
 *
 * The API reads the GitHub releases of heuwels/lector and keeps them in memory.
 * The browser never calls GitHub, so GitHub never sees the address of a learner.
 * One API process makes at most one call to GitHub in each cache period.
 *
 * Set RELEASE_FETCH=0 to stop the calls. Then the route returns no releases,
 * and the UI shows a link to the releases page only. An offline host needs it.
 */

export const RELEASES_URL = 'https://api.github.com/repos/heuwels/lector/releases?per_page=30';
export const RELEASES_PAGE_URL = 'https://github.com/heuwels/lector/releases';

/** The number of app releases the route returns. */
export const MAX_RELEASES = 20;
const FETCH_TIMEOUT_MS = 5_000;
const CACHE_OK_MS = 6 * 60 * 60 * 1000;
const CACHE_FAILED_MS = 15 * 60 * 1000;
/** One release body is about 4 KB. A body above this limit is cut. */
const MAX_BODY_CHARS = 20_000;

export interface Release {
  /** The semver with no `v`, e.g. "3.18.0". */
  version: string;
  /** The git tag, e.g. "v3.18.0". */
  tag: string;
  /** The title after the version, e.g. "A Spanish interface". Empty if none. */
  title: string;
  /** The release notes, as Markdown. */
  body: string;
  /** ISO-8601 time of publication. */
  publishedAt: string;
  url: string;
}

export interface ReleasesResponse {
  /** False when RELEASE_FETCH=0. */
  enabled: boolean;
  /** False when GitHub did not answer. The list is then empty. */
  available: boolean;
  /** App releases, newest first. */
  releases: Release[];
  releasesUrl: string;
}

const APP_TAG = /^v(\d+\.\d+\.\d+)$/;

/** Turn the GitHub release list into app releases, newest first. */
export function parseGithubReleases(raw: unknown): Release[] {
  if (!Array.isArray(raw)) return [];
  const releases: Release[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (r.draft === true || r.prerelease === true) continue;
    const tag = typeof r.tag_name === 'string' ? r.tag_name : '';
    const match = APP_TAG.exec(tag);
    // Dictionary releases (dict-*) and odd tags are not app releases.
    if (!match) continue;
    const publishedAt = typeof r.published_at === 'string' ? r.published_at : '';
    const name = typeof r.name === 'string' ? r.name : '';
    const body = typeof r.body === 'string' ? r.body : '';
    const url = typeof r.html_url === 'string' ? r.html_url : `${RELEASES_PAGE_URL}/tag/${tag}`;
    releases.push({
      version: match[1],
      tag,
      title: releaseTitle(name, tag),
      body: body.length > MAX_BODY_CHARS ? `${body.slice(0, MAX_BODY_CHARS)}\n\n…` : body,
      publishedAt,
      url,
    });
  }
  releases.sort((a, b) => compareVersions(b.version, a.version));
  return releases.slice(0, MAX_RELEASES);
}

/** "v3.18.0 — A Spanish interface" → "A Spanish interface". */
export function releaseTitle(name: string, tag: string): string {
  const trimmed = name.trim();
  if (trimmed === tag || trimmed === '') return '';
  const dash = /^v?\d+\.\d+\.\d+\s*[—–-]\s*/.exec(trimmed);
  return dash ? trimmed.slice(dash[0].length) : trimmed;
}

/** Compare "a.b.c" strings. Negative when a is older than b. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export type FetchReleases = () => Promise<unknown>;

export const fetchGithubReleases: FetchReleases = async () => {
  const res = await fetch(RELEASES_URL, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'lector-release-notes' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`GitHub releases: HTTP ${res.status}`);
  return res.json();
};

interface ReleaseRouteDeps {
  fetchReleases: FetchReleases;
  /** Read at each request, so a test can change it. */
  enabled: () => boolean;
  now: () => number;
}

export function makeReleaseRoutes({ fetchReleases, enabled, now }: ReleaseRouteDeps): Hono {
  const app = new Hono();
  let cache: { releases: Release[] | null; expires: number } | null = null;
  let pending: Promise<Release[] | null> | null = null;

  async function load(): Promise<Release[] | null> {
    if (cache && cache.expires > now()) return cache.releases;
    // Requests that arrive during a fetch share it.
    pending ??= fetchReleases()
      .then((raw) => {
        const releases = parseGithubReleases(raw);
        cache = { releases, expires: now() + CACHE_OK_MS };
        return releases;
      })
      .catch((err) => {
        console.warn('[releases] cannot read the GitHub releases:', err);
        // Keep the last good list if there is one. Try again later.
        const releases = cache?.releases ?? null;
        cache = { releases, expires: now() + CACHE_FAILED_MS };
        return releases;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  }

  // GET /api/releases
  app.get('/', async (c) => {
    if (!enabled()) {
      return c.json<ReleasesResponse>({
        enabled: false,
        available: false,
        releases: [],
        releasesUrl: RELEASES_PAGE_URL,
      });
    }
    const releases = await load();
    return c.json<ReleasesResponse>({
      enabled: true,
      available: releases !== null,
      releases: releases ?? [],
      releasesUrl: RELEASES_PAGE_URL,
    });
  });

  return app;
}

export function releaseFetchEnabled(): boolean {
  return process.env.RELEASE_FETCH !== '0';
}

export default makeReleaseRoutes({
  fetchReleases: fetchGithubReleases,
  enabled: releaseFetchEnabled,
  now: Date.now,
});
