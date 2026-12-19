// Release notes for the "What's new" dialog and the update notice.
//
// The API reads the GitHub releases (api/src/routes/releases.ts). This module
// compares them with the version of this bundle.

import { apiFetch } from './api-base';

export interface Release {
  /** The semver with no `v`, e.g. "3.18.0". */
  version: string;
  tag: string;
  title: string;
  /** The release notes, as Markdown. */
  body: string;
  publishedAt: string;
  url: string;
}

export interface ReleasesResponse {
  enabled: boolean;
  available: boolean;
  releases: Release[];
  releasesUrl: string;
}

export const RELEASES_PAGE_URL = 'https://github.com/heuwels/lector/releases';

/** The settings key that holds the last release the learner saw. */
export const LAST_SEEN_RELEASE_KEY = 'lastSeenRelease';

/**
 * The release a build comes from, e.g. "3.18.0".
 *
 * The build version is a `git describe` string. A release image reads
 * "v3.18.0". A cloud deploy reads "v3.18.0-3-gabc1234", which is the release
 * 3.18.0 plus 3 commits. Both give "3.18.0". A bare SHA or "unknown" gives
 * null, because the build has no release.
 */
export function releaseOfBuild(version: string): string | null {
  const match = /^v(\d+\.\d+\.\d+)(?:-\d+-g[0-9a-f]+)?(?:-dirty)?$/.exec(version);
  return match ? match[1] : null;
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

export function isVersion(value: unknown): value is string {
  return typeof value === 'string' && /^\d+\.\d+\.\d+$/.test(value);
}

/**
 * The releases after `lastSeen`, up to and including `current`, newest first.
 * A release newer than this build is not in the list: the learner does not
 * have it yet.
 */
export function unseenReleases(releases: Release[], lastSeen: string, current: string): Release[] {
  return releases
    .filter(
      (r) => compareVersions(r.version, lastSeen) > 0 && compareVersions(r.version, current) <= 0,
    )
    .sort((a, b) => compareVersions(b.version, a.version));
}

/** The newest release, if it is newer than this build. */
export function availableUpdate(releases: Release[], current: string): Release | null {
  const newest = releases.reduce<Release | null>(
    (best, r) => (best === null || compareVersions(r.version, best.version) > 0 ? r : best),
    null,
  );
  return newest && compareVersions(newest.version, current) > 0 ? newest : null;
}

/**
 * Remove the `## Self-host` section of a release body. The section gives image
 * tags, which mean nothing to a learner on Lector Cloud.
 */
export function withoutSelfHostSection(body: string): string {
  const lines = body.split('\n');
  const out: string[] = [];
  let skipping = false;
  for (const line of lines) {
    if (/^##\s/.test(line)) skipping = /^##\s+self-host/i.test(line);
    if (!skipping) out.push(line);
  }
  return out.join('\n').trimEnd();
}

const EMPTY: ReleasesResponse = {
  enabled: false,
  available: false,
  releases: [],
  releasesUrl: RELEASES_PAGE_URL,
};

let request: Promise<ReleasesResponse> | null = null;

/** Read the releases from the API. Never throws. Calls share one request. */
export function getReleases(): Promise<ReleasesResponse> {
  request ??= apiFetch('/api/releases')
    .then(async (res) => (res.ok ? ((await res.json()) as ReleasesResponse) : EMPTY))
    .catch(() => EMPTY)
    .then((body) => {
      // Ask again on the next call if this one failed.
      if (!body.available) request = null;
      return body;
    });
  return request;
}

/** For tests. */
export function resetReleasesRequest(): void {
  request = null;
}
