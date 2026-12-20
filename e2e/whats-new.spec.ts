import { test, expect, type Page } from '@playwright/test';
import { apiUrl } from './api';

// The API reads release notes from GitHub. The e2e servers run with
// RELEASE_FETCH=0, so each test serves its own list from /api/releases.

function release(version: string, title: string, body: string) {
  return {
    version,
    tag: `v${version}`,
    title,
    body,
    publishedAt: '2026-12-18T23:24:23Z',
    url: `https://github.com/heuwels/lector/releases/tag/v${version}`,
  };
}

const NOTES = [
  'Lector has a new reader.',
  '',
  '## Reader',
  '',
  '| Pack | Words |',
  '| --- | --- |',
  '| Gaelic | 16,909 |',
  '',
  '- **Mark remaining words as known.**',
  '',
  '## Self-host',
  '',
  '    ghcr.io/heuwels/lector:1.0.0',
].join('\n');

/** The release of the bundle under test, from the Build row of Settings → About. */
async function bundleRelease(page: Page): Promise<string | null> {
  await page.goto('/settings');
  await expect(page.getByText('Build', { exact: true })).toBeVisible();
  const build = await page
    .getByText(/^v\d+\.\d+\.\d+/)
    .first()
    .textContent({ timeout: 2_000 })
    .catch(() => null);
  return /^v(\d+\.\d+\.\d+)/.exec(build ?? '')?.[1] ?? null;
}

async function setLastSeen(page: Page, value: string) {
  const res = await page.request.put(apiUrl('/api/settings/lastSeenRelease'), {
    data: { value },
  });
  expect(res.ok()).toBe(true);
}

async function lastSeen(page: Page): Promise<unknown> {
  return (await page.request.get(apiUrl('/api/settings/lastSeenRelease'))).json();
}

async function serveReleases(page: Page, body: object) {
  await page.route('**/api/releases', (route) =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

test.describe("What's new", () => {
  let current: string | null = null;

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    current = await bundleRelease(page);
    // A build with no release tag has no notes to show.
    test.skip(current === null, 'the bundle has no release version');
  });

  test.afterEach(async ({ page }) => {
    // Leave the setting at this release, so no other spec sees a notice.
    if (current) await setLastSeen(page, current);
    await page.evaluate(() => localStorage.removeItem('lector-dismissed-update'));
  });

  test('after an update, a toast opens the notes since the last seen release', async ({
    page,
  }, testInfo) => {
    await setLastSeen(page, '0.0.1');
    await serveReleases(page, {
      enabled: true,
      available: true,
      releasesUrl: 'https://github.com/heuwels/lector/releases',
      releases: [
        release('99.0.0', 'Not in this build', 'Future notes.'),
        release('1.0.0', 'A new reader', NOTES),
        release('0.5.0', 'Older', 'Older notes.'),
        release('0.0.1', 'Seen', 'Seen notes.'),
      ],
    });

    await page.goto('/');
    const updated = page.getByText(`Version ${current} of Lector has been released!`);
    await expect(updated).toBeVisible();
    // The toast shows once: the setting now holds this release.
    await expect.poll(() => lastSeen(page)).toBe(current);

    await page.getByRole('button', { name: "What's new" }).click();
    const dialog = page.getByTestId('whats-new-dialog');
    await expect(dialog).toBeVisible();
    const releases = dialog.getByTestId('whats-new-release');
    await expect(releases).toHaveCount(2);
    await expect(releases.nth(0)).toContainText('v1.0.0 · A new reader');
    await expect(releases.nth(1)).toContainText('v0.5.0 · Older');
    // GitHub Markdown renders: a table, and a bold list item.
    await expect(dialog.getByRole('cell', { name: 'Gaelic' })).toBeVisible();
    await expect(dialog.locator('strong', { hasText: 'Mark remaining words' })).toBeVisible();
    // Self-host shows the image tags.
    await expect(dialog.getByText('ghcr.io/heuwels/lector:1.0.0')).toBeVisible();
    await testInfo.attach('whats-new-dialog', {
      body: await dialog.screenshot(),
      contentType: 'image/png',
    });

    // One toast at a time: the update notice waits for the next page load.
    await page.keyboard.press('Escape');
    await expect(page.getByText('Lector v99.0.0 is available.')).toHaveCount(0);

    await page.reload();
    await expect(page.getByText(`Version ${current} of Lector has been released!`)).toHaveCount(0);
    // In self-host, a toast tells the operator about the newer release.
    const update = page.getByText('Lector v99.0.0 is available.');
    await expect(update).toBeVisible();
    await testInfo.attach('update-toast', {
      body: await page.locator('[data-sonner-toast]').filter({ has: update }).screenshot(),
      contentType: 'image/png',
    });

    // Closing it stores the release, so it does not show again.
    await page.getByRole('button', { name: 'Close toast' }).click();
    await page.reload();
    await expect(page.getByText(`Version ${current} of Lector has been released!`)).toHaveCount(0);
    await expect(update).toHaveCount(0);
  });

  test('Settings → About shows an available update and the recent notes', async ({ page }) => {
    await serveReleases(page, {
      enabled: true,
      available: true,
      releasesUrl: 'https://github.com/heuwels/lector/releases',
      releases: [
        release('99.0.0', 'Not in this build', 'Future notes.'),
        release(current!, 'This build', 'Notes of this build.'),
      ],
    });
    await page.goto('/settings');
    await expect(page.getByTestId('update-available')).toHaveText('v99.0.0 is available');

    await page.getByTestId('open-whats-new').click();
    const dialog = page.getByTestId('whats-new-dialog');
    await expect(dialog.getByTestId('whats-new-release')).toHaveCount(1);
    await expect(dialog).toContainText('Notes of this build.');
  });

  test('says so when the notes cannot load', async ({ page }) => {
    await serveReleases(page, {
      enabled: false,
      available: false,
      releasesUrl: 'https://github.com/heuwels/lector/releases',
      releases: [],
    });
    await page.goto('/settings');
    await expect(page.getByTestId('update-available')).toHaveCount(0);
    await page.getByTestId('open-whats-new').click();
    const dialog = page.getByTestId('whats-new-dialog');
    await expect(dialog.getByTestId('whats-new-unavailable')).toBeVisible();
    await expect(dialog.getByRole('link', { name: 'All releases on GitHub' })).toHaveAttribute(
      'href',
      'https://github.com/heuwels/lector/releases',
    );
  });
});
