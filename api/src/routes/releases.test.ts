import '../test-guard';
import { describe, expect, test } from 'bun:test';
import {
  compareVersions,
  makeReleaseRoutes,
  MAX_RELEASES,
  parseGithubReleases,
  releaseTitle,
  type ReleasesResponse,
} from './releases';

function ghRelease(tag: string, extra: Record<string, unknown> = {}) {
  return {
    tag_name: tag,
    name: `${tag} — Title of ${tag}`,
    body: `Notes for ${tag}.`,
    published_at: '2026-12-18T23:24:23Z',
    html_url: `https://github.com/heuwels/lector/releases/tag/${tag}`,
    draft: false,
    prerelease: false,
    ...extra,
  };
}

function routes(opts: {
  fetchReleases: () => Promise<unknown>;
  enabled?: boolean;
  clock?: { t: number };
}) {
  const clock = opts.clock ?? { t: 0 };
  return makeReleaseRoutes({
    fetchReleases: opts.fetchReleases,
    enabled: () => opts.enabled ?? true,
    now: () => clock.t,
  });
}

async function get(app: ReturnType<typeof routes>): Promise<ReleasesResponse> {
  const res = await app.request('/');
  expect(res.status).toBe(200);
  return res.json();
}

describe('parseGithubReleases', () => {
  test('keeps app releases only, newest first', () => {
    const releases = parseGithubReleases([
      ghRelease('v3.9.0'),
      ghRelease('dict-en-es-2026-12-18'),
      ghRelease('v3.18.0'),
      ghRelease('v3.19.0-rc.1'),
      ghRelease('v3.20.0', { draft: true }),
      ghRelease('v3.21.0', { prerelease: true }),
      ghRelease('v3.10.0'),
      null,
      'junk',
    ]);
    expect(releases.map((r) => r.version)).toEqual(['3.18.0', '3.10.0', '3.9.0']);
    expect(releases[0]).toEqual({
      version: '3.18.0',
      tag: 'v3.18.0',
      title: 'Title of v3.18.0',
      body: 'Notes for v3.18.0.',
      publishedAt: '2026-12-18T23:24:23Z',
      url: 'https://github.com/heuwels/lector/releases/tag/v3.18.0',
    });
  });

  test('returns no releases for a body that is not a list', () => {
    expect(parseGithubReleases({ message: 'API rate limit exceeded' })).toEqual([]);
  });

  test('keeps the newest releases up to the limit', () => {
    const raw = Array.from({ length: MAX_RELEASES + 5 }, (_, i) => ghRelease(`v1.${i}.0`));
    const releases = parseGithubReleases(raw);
    expect(releases).toHaveLength(MAX_RELEASES);
    expect(releases[0].version).toBe(`1.${MAX_RELEASES + 4}.0`);
  });
});

describe('releaseTitle', () => {
  test('removes the version from the name', () => {
    expect(releaseTitle('v3.18.0 — A Spanish interface', 'v3.18.0')).toBe('A Spanish interface');
    expect(releaseTitle('v3.15.0 - Norwegian', 'v3.15.0')).toBe('Norwegian');
    expect(releaseTitle('v3.15.0', 'v3.15.0')).toBe('');
    expect(releaseTitle('', 'v3.15.0')).toBe('');
    expect(releaseTitle('Big release', 'v3.15.0')).toBe('Big release');
  });
});

describe('compareVersions', () => {
  test('compares each part as a number', () => {
    expect(compareVersions('3.10.0', '3.9.0')).toBeGreaterThan(0);
    expect(compareVersions('3.9.9', '3.10.0')).toBeLessThan(0);
    expect(compareVersions('3.18.0', '3.18.0')).toBe(0);
  });
});

describe('GET /api/releases', () => {
  test('returns the releases and caches them', async () => {
    let calls = 0;
    const clock = { t: 0 };
    const app = routes({
      clock,
      fetchReleases: async () => {
        calls++;
        return [ghRelease('v3.18.0'), ghRelease('v3.17.0')];
      },
    });

    const body = await get(app);
    expect(body.enabled).toBe(true);
    expect(body.available).toBe(true);
    expect(body.releases.map((r) => r.version)).toEqual(['3.18.0', '3.17.0']);
    expect(body.releasesUrl).toBe('https://github.com/heuwels/lector/releases');

    await get(app);
    expect(calls).toBe(1);

    // After six hours the route asks GitHub again.
    clock.t += 6 * 60 * 60 * 1000 + 1;
    await get(app);
    expect(calls).toBe(2);
  });

  test('makes one call for requests that arrive together', async () => {
    let calls = 0;
    const app = routes({
      fetchReleases: async () => {
        calls++;
        await new Promise((r) => setTimeout(r, 10));
        return [ghRelease('v3.18.0')];
      },
    });
    await Promise.all([get(app), get(app), get(app)]);
    expect(calls).toBe(1);
  });

  test('reports no releases when GitHub fails, and tries again later', async () => {
    let fail = true;
    let calls = 0;
    const clock = { t: 0 };
    const app = routes({
      clock,
      fetchReleases: async () => {
        calls++;
        if (fail) throw new Error('offline');
        return [ghRelease('v3.18.0')];
      },
    });

    const failed = await get(app);
    expect(failed).toMatchObject({ enabled: true, available: false, releases: [] });

    // The failure is cached for 15 minutes, so an offline host is not slow.
    fail = false;
    await get(app);
    expect(calls).toBe(1);

    clock.t += 15 * 60 * 1000 + 1;
    const ok = await get(app);
    expect(ok.available).toBe(true);
    expect(ok.releases).toHaveLength(1);
  });

  test('keeps the last good list when a later call fails', async () => {
    let fail = false;
    const clock = { t: 0 };
    const app = routes({
      clock,
      fetchReleases: async () => {
        if (fail) throw new Error('rate limit');
        return [ghRelease('v3.18.0')];
      },
    });
    await get(app);
    fail = true;
    clock.t += 7 * 60 * 60 * 1000;
    const body = await get(app);
    expect(body.available).toBe(true);
    expect(body.releases.map((r) => r.version)).toEqual(['3.18.0']);
  });

  test('makes no call when RELEASE_FETCH=0', async () => {
    let calls = 0;
    const app = routes({
      enabled: false,
      fetchReleases: async () => {
        calls++;
        return [];
      },
    });
    const body = await get(app);
    expect(body).toEqual({
      enabled: false,
      available: false,
      releases: [],
      releasesUrl: 'https://github.com/heuwels/lector/releases',
    });
    expect(calls).toBe(0);
  });
});
