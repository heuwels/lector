import { test, expect, type Page } from '@playwright/test';
import { apiUrl } from './api';

// The availability gate (#585). English ships as a hidden pack: no picker
// offers it unless the deployment lists it in LECTOR_PREVIEW_LANGUAGES. The
// gate is for the interface only. An account that already uses English, set
// through the API, keeps working in it.

// A screenshot in the HTML report, as proof of what the picker offers.
async function attachProof(page: Page, name: string) {
  await test.info().attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

async function resetToAfrikaans(page: Page) {
  await page.request.put(apiUrl('/api/settings/targetLanguage'), { data: { value: 'af' } });
  await page.request.put(apiUrl('/api/settings/enabledLanguages'), { data: { value: ['af'] } });
}

// Keep the deployment's real /__env.js (the Docker pass needs its API_URL) and
// add the preview list on top.
async function previewEnglish(page: Page) {
  await page.route('**/__env.js', async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    await route.fulfill({
      response,
      contentType: 'application/javascript',
      body: `${body}\nwindow.__ENV__ = Object.assign(window.__ENV__ || {}, { LECTOR_PREVIEW_LANGUAGES: 'en' });\n`,
    });
  });
}

// /setup sends a learner with a finished guide back to the library, so give
// the page a learner with no guide yet. Nothing here writes onboarding state.
async function openSetup(page: Page) {
  await page.route('**/api/onboarding', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ progress: null, profile: null, events: [] }),
    }),
  );
  await page.goto('/setup');
  await expect(page.getByRole('heading', { name: 'Welcome to Lector' })).toBeVisible({
    timeout: 15000,
  });
  await expect(page.getByTestId('setup-language-af')).toBeVisible();
}

async function openSidebarPicker(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const selector = page.locator('aside').getByTestId('language-selector');
  await expect(selector).toBeVisible();
  await selector.click();
  await page.getByTestId('language-add-toggle').first().click();
  await expect(page.getByTestId('language-add-option-pt').first()).toBeVisible();
  return selector;
}

test.describe('Hidden language packs', () => {
  test.beforeEach(async ({ page }) => {
    await resetToAfrikaans(page);
  });

  test.afterEach(async ({ page }) => {
    await resetToAfrikaans(page);
  });

  test('the setup page does not offer English by default', async ({ page }) => {
    await openSetup(page);
    await expect(page.getByTestId('setup-language-de')).toBeVisible();
    await expect(page.getByTestId('setup-language-en')).toHaveCount(0);
    await attachProof(page, 'setup-default');
  });

  test('the setup page offers English under the preview override', async ({ page }) => {
    await previewEnglish(page);
    await openSetup(page);
    await expect(page.getByTestId('setup-language-en')).toBeVisible();
    await page.getByTestId('setup-language-en').scrollIntoViewIfNeeded();
    await attachProof(page, 'setup-preview');
  });

  test('the language selector does not offer English by default', async ({ page }) => {
    await openSidebarPicker(page);
    await expect(page.getByTestId('language-add-option-en')).toHaveCount(0);
    await expect(page.getByTestId('language-option-en')).toHaveCount(0);
    await attachProof(page, 'selector-default');
  });

  test('the language selector offers English under the preview override', async ({ page }) => {
    await previewEnglish(page);
    await openSidebarPicker(page);
    await expect(page.getByTestId('language-add-option-en').first()).toBeVisible();
    await page.getByTestId('language-add-option-en').first().scrollIntoViewIfNeeded();
    await attachProof(page, 'selector-preview');
  });

  test('an account that opted into English through the API keeps it listed', async ({ page }) => {
    await page.request.put(apiUrl('/api/settings/enabledLanguages'), {
      data: { value: ['af', 'en'] },
    });
    await openSidebarPicker(page);
    await expect(page.getByTestId('language-option-en').first()).toBeVisible();
    await expect(page.getByTestId('language-add-option-en')).toHaveCount(0);
  });

  test('an account whose active language is English keeps working in English', async ({ page }) => {
    await page.request.put(apiUrl('/api/settings/targetLanguage'), { data: { value: 'en' } });
    await page.addInitScript(() => {
      window.localStorage.setItem('lector-target-language', 'en');
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    const selector = page.locator('aside').getByTestId('language-selector');
    await expect(selector).toHaveAttribute('aria-label', 'Language: English');

    await selector.click();
    await expect(page.getByTestId('language-option-en').first()).toBeVisible();
    await expect(page.getByTestId('language-option-af').first()).toBeVisible();
  });
});
