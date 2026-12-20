import { describe, expect, it } from 'vitest';
import { noticeFor } from '@/components/WhatsNew';
import {
  availableUpdate,
  compareVersions,
  type Release,
  releaseOfBuild,
  unseenReleases,
  withoutSelfHostSection,
} from '@/lib/releases';

function release(version: string): Release {
  return {
    version,
    tag: `v${version}`,
    title: '',
    body: '',
    publishedAt: '2026-12-18T00:00:00Z',
    url: `https://github.com/heuwels/lector/releases/tag/v${version}`,
  };
}

describe('releaseOfBuild', () => {
  it('reads the release of a release image and of a cloud deploy', () => {
    expect(releaseOfBuild('v3.18.0')).toBe('3.18.0');
    expect(releaseOfBuild('v3.18.0-3-gabc1234')).toBe('3.18.0');
    expect(releaseOfBuild('v3.18.0-3-gabc1234-dirty')).toBe('3.18.0');
  });

  it('gives null for a build with no release', () => {
    expect(releaseOfBuild('unknown')).toBeNull();
    expect(releaseOfBuild('abc1234')).toBeNull();
    expect(releaseOfBuild('v3.19.0-rc.1')).toBeNull();
  });
});

describe('compareVersions', () => {
  it('compares each part as a number', () => {
    expect(compareVersions('3.10.0', '3.9.0')).toBeGreaterThan(0);
    expect(compareVersions('3.9.0', '3.10.0')).toBeLessThan(0);
    expect(compareVersions('3.18.0', '3.18.0')).toBe(0);
  });
});

describe('unseenReleases', () => {
  const all = [release('3.19.0'), release('3.16.0'), release('3.18.0'), release('3.17.0')];

  it('gives the releases after the last seen one, up to this build, newest first', () => {
    expect(unseenReleases(all, '3.16.0', '3.18.0').map((r) => r.version)).toEqual([
      '3.18.0',
      '3.17.0',
    ]);
  });

  it('gives nothing when the learner saw this release', () => {
    expect(unseenReleases(all, '3.18.0', '3.18.0')).toEqual([]);
  });
});

describe('availableUpdate', () => {
  it('gives the newest release when it is newer than this build', () => {
    const all = [release('3.17.0'), release('3.19.0'), release('3.18.0')];
    expect(availableUpdate(all, '3.18.0')?.version).toBe('3.19.0');
  });

  it('gives null when this build is the newest', () => {
    expect(availableUpdate([release('3.18.0')], '3.18.0')).toBeNull();
    expect(availableUpdate([], '3.18.0')).toBeNull();
  });
});

describe('withoutSelfHostSection', () => {
  it('removes the Self-host section and keeps the others', () => {
    const body = [
      'Intro.',
      '',
      '## Reader',
      '- A change.',
      '',
      '## Self-host',
      '',
      '    ghcr.io/heuwels/lector:3.18.0',
      '',
      '## Fixes',
      '- A fix.',
    ].join('\n');
    expect(withoutSelfHostSection(body)).toBe(
      ['Intro.', '', '## Reader', '- A change.', '', '## Fixes', '- A fix.'].join('\n'),
    );
  });
});

describe('noticeFor', () => {
  it('stores the release without a notice when none is stored', () => {
    expect(noticeFor(undefined, '3.18.0')).toBe('remember');
    expect(noticeFor(null, '3.18.0')).toBe('remember');
    expect(noticeFor('junk', '3.18.0')).toBe('remember');
  });

  it('announces a release newer than the stored one', () => {
    expect(noticeFor('3.17.0', '3.18.0')).toBe('announce');
  });

  it('stays quiet for the same release or an older bundle', () => {
    expect(noticeFor('3.18.0', '3.18.0')).toBe('none');
    expect(noticeFor('3.19.0', '3.18.0')).toBe('none');
  });
});
