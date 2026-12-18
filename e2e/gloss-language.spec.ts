import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { apiUrl } from './api';

// Gloss language per study language (#583). Every deployment offers each pack that can
// gloss since #584, so the Settings block needs no preview variable.

async function reset(page: Page) {
  await page.request.put(apiUrl('/api/settings/targetLanguage'), { data: { value: 'af' } });
  await page.request.put(apiUrl('/api/settings/enabledLanguages'), { data: { value: ['af'] } });
  await page.request.delete(apiUrl('/api/settings/glossLanguage'));
  await page.request.delete(apiUrl('/api/settings/glossLanguageOverrides'));
}

async function openSettings(page: Page) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/settings');
  await page.waitForLoadState('networkidle');
  const section = page.getByTestId('languages-settings');
  await expect(section).toBeVisible();
  return section;
}

async function attachShot(page: Page, testInfo: TestInfo, name: string) {
  const body = await page.getByTestId('languages-settings').screenshot();
  await testInfo.attach(name, { body, contentType: 'image/png' });
}

async function storedSetting(page: Page, key: string) {
  return (await page.request.get(apiUrl(`/api/settings/${key}`))).json();
}

test.describe('Gloss language settings', () => {
  test.beforeEach(async ({ page }) => {
    await reset(page);
  });

  test.afterEach(async ({ page }) => {
    await reset(page);
  });

  test('the default and two overrides persist', async ({ page }, testInfo) => {
    await page.request.put(apiUrl('/api/settings/enabledLanguages'), {
      data: { value: ['af', 'de', 'es'] },
    });
    await openSettings(page);

    const block = page.getByTestId('gloss-language-settings');
    await expect(block).toBeVisible();
    await expect(block.getByTestId('gloss-language-default')).toHaveValue('en');
    // A study language is never offered as its own gloss language.
    await expect(
      block.getByTestId('gloss-language-override-es').locator('option[value="es"]'),
    ).toHaveCount(0);

    await block.getByTestId('gloss-language-default').selectOption('es');
    await expect.poll(() => storedSetting(page, 'glossLanguage')).toBe('es');
    // The default now equals the Spanish study language, so Spanish falls back.
    await expect(block.getByTestId('gloss-language-notice-es')).toContainText(
      'Lector uses English for this language',
    );

    await block.getByTestId('gloss-language-override-af').selectOption('fr');
    await expect.poll(() => storedSetting(page, 'glossLanguageOverrides')).toEqual({ af: 'fr' });
    await block.getByTestId('gloss-language-override-de').selectOption('en');
    await expect
      .poll(() => storedSetting(page, 'glossLanguageOverrides'))
      .toEqual({ af: 'fr', de: 'en' });

    await page.reload();
    await page.waitForLoadState('networkidle');
    await expect(block.getByTestId('gloss-language-default')).toHaveValue('es');
    await expect(block.getByTestId('gloss-language-override-af')).toHaveValue('fr');
    await expect(block.getByTestId('gloss-language-override-de')).toHaveValue('en');
    await expect(block.getByTestId('gloss-language-override-es')).toHaveValue('');
    await attachShot(page, testInfo, 'settings-gloss-languages');

    await block.getByTestId('gloss-language-override-af').selectOption('');
    await expect.poll(() => storedSetting(page, 'glossLanguageOverrides')).toEqual({ de: 'en' });
  });

  test('a gloss language that the server cannot use shows the notice', async ({
    page,
  }, testInfo) => {
    await page.route('**/api/settings/gloss-languages', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          offered: [
            { code: 'en', name: 'English', native: 'English' },
            { code: 'es', name: 'Spanish', native: 'Español' },
          ],
          default: 'en',
          overrides: { af: 'fr' },
          languages: [
            {
              language: 'af',
              override: 'fr',
              requested: 'fr',
              effective: 'en',
              fallbackReason: 'not-offered',
            },
          ],
        }),
      }),
    );
    await openSettings(page);

    await expect(page.getByTestId('gloss-language-notice-af')).toHaveText(
      'Meanings in Français are not ready for this language. Lector uses English until they are.',
    );
    await attachShot(page, testInfo, 'settings-fallback-notice');
  });

  test('the server rejects a language that cannot gloss', async ({ page }) => {
    const res = await page.request.put(apiUrl('/api/settings/glossLanguageOverrides'), {
      data: { value: { af: 'la' } },
    });
    expect(res.status()).toBe(400);
    const same = await page.request.put(apiUrl('/api/settings/glossLanguageOverrides'), {
      data: { value: { es: 'es' } },
    });
    expect(same.status()).toBe(400);
  });
});
