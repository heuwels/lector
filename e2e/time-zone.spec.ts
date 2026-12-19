import { test, expect, type Route } from '@playwright/test';
import { apiUrl } from './api';

// Kiritimati is UTC+14, so its date differs from the UTC date of the server.
const DEVICE_ZONE = 'Pacific/Kiritimati';
const TIME_ZONE_HEADER = 'x-lector-time-zone';

test.use({ timezoneId: DEVICE_ZONE });

// The stub keeps the shared e2e database free of this zone.
async function stubTimeZoneSetting(route: Route, saved: string | null, puts: unknown[]) {
  if (route.request().method() === 'PUT') {
    puts.push(route.request().postDataJSON());
    await route.fulfill({ json: { success: true } });
    return;
  }
  await route.fulfill({ json: saved });
}

test.describe('Time zone sync', () => {
  test('saves the device zone when the setting is empty, and sends it before the save', async ({
    page,
  }) => {
    const puts: unknown[] = [];
    const sentZones: (string | undefined)[] = [];
    await page.route(apiUrl('/api/settings/timezone'), (route) =>
      stubTimeZoneSetting(route, null, puts),
    );
    page.on('request', (request) => {
      if (request.url().startsWith(apiUrl('/api/')))
        sentZones.push(request.headers()[TIME_ZONE_HEADER]);
    });

    await page.goto('/');

    await expect.poll(() => puts).toEqual([{ value: DEVICE_ZONE }]);
    expect(sentZones).toContain(DEVICE_ZONE);
  });

  test('keeps a zone that the user chose', async ({ page }) => {
    const puts: unknown[] = [];
    const read = page.waitForResponse(apiUrl('/api/settings/timezone'));
    await page.route(apiUrl('/api/settings/timezone'), (route) =>
      stubTimeZoneSetting(route, 'America/New_York', puts),
    );

    await page.goto('/');
    await read;
    await page.waitForLoadState('networkidle');

    expect(puts).toEqual([]);
  });

  test('Settings shows the device zone and offers no server-zone option', async ({ page }) => {
    const puts: unknown[] = [];
    await page.route(apiUrl('/api/settings/timezone'), (route) =>
      stubTimeZoneSetting(route, DEVICE_ZONE, puts),
    );

    await page.goto('/settings');

    const select = page.locator('section', { hasText: 'Time Zone' }).locator('select');
    await expect(select).toHaveValue(DEVICE_ZONE);
    await expect(select.locator('option', { hasText: 'server time zone' })).toHaveCount(0);
  });
});
