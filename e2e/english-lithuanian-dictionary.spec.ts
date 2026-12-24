import { test, expect, type Page, type Route } from '@playwright/test';
import { apiUrl } from './api';
import { pickLanguage } from './language-helpers';

const TITLE = 'English Lithuanian dictionary E2E';
const MISS = `xqzvocab${Date.now().toString(36)}`;

async function switchToEnglish(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const selector = page.locator('aside').getByTestId('language-selector');
  await selector.click();
  await pickLanguage(page, 'en');
  await expect(selector).toContainText('English');
}

async function importLesson(page: Page, textContent: string): Promise<string> {
  const response = await page.request.post(apiUrl('/api/collections'), {
    data: { title: TITLE, language: 'en' },
  });
  const { id } = await response.json();
  await page.request.post(apiUrl(`/api/collections/${id}/lessons`), {
    data: { title: 'Test', textContent },
  });
  const lessons = await (await page.request.get(apiUrl(`/api/collections/${id}/lessons`))).json();
  await page.goto(`/read/${lessons[0].id}`);
  await page.waitForLoadState('networkidle');
  return id;
}

test.describe('English-to-Lithuanian dictionary', () => {
  let collectionId: string;
  let modelCalls: number;

  test.beforeEach(async ({ page }) => {
    modelCalls = 0;
    await page.request.put(apiUrl('/api/settings/enabledLanguages'), {
      data: { value: ['af', 'en'] },
    });
    await page.request.put(apiUrl('/api/settings/glossLanguageOverrides'), {
      data: { value: { en: 'lt' } },
    });
    await switchToEnglish(page);

    const collections = await (await page.request.get(apiUrl('/api/collections'))).json();
    for (const collection of collections) {
      if (collection.title === TITLE) {
        await page.request.delete(apiUrl(`/api/collections/${collection.id}`));
      }
    }

    await page.route('**/api/translate/gloss', async (route: Route) => {
      modelCalls++;
      await route.fulfill({ status: 200, contentType: 'text/plain', body: 'nežinomas žodis' });
    });
    await page.route('**/api/translate', async (route: Route) => {
      modelCalls++;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ translation: 'nežinomas žodis', partOfSpeech: 'noun' }),
      });
    });
  });

  test.afterEach(async ({ page }) => {
    if (collectionId) await page.request.delete(apiUrl(`/api/collections/${collectionId}`));
    await page.request.put(apiUrl('/api/settings/targetLanguage'), { data: { value: 'af' } });
    await page.request.put(apiUrl('/api/settings/enabledLanguages'), {
      data: { value: ['af'] },
    });
    await page.request.delete(apiUrl('/api/settings/glossLanguageOverrides'));
  });

  test('a common English word is shown from the on-device dictionary without an AI call', async ({
    page,
  }) => {
    collectionId = await importLesson(page, 'Hello, dog.');
    const word = page.locator('article span.cursor-pointer', { hasText: 'Hello' });
    await expect(word).toBeVisible();
    await word.click();

    const drawer = page.getByTestId('translation-drawer');
    await expect(drawer).toHaveClass(/translate-x-0/);
    await expect(drawer.getByText('on-device')).toBeVisible();
    await expect(drawer.getByText('labas', { exact: false })).toBeVisible();
    expect(modelCalls).toBe(0);
  });

  test('an irregular English form resolves to its lemma', async ({ page }) => {
    collectionId = await importLesson(page, 'I went home.');
    const word = page.locator('article span.cursor-pointer', { hasText: 'went' });
    await expect(word).toBeVisible();
    await word.click();

    const drawer = page.getByTestId('translation-drawer');
    await expect(drawer).toHaveClass(/translate-x-0/);
    await expect(drawer.getByText('eiti', { exact: false })).toBeVisible();
    expect(modelCalls).toBe(0);
  });

  test('an English word missing from the pair still falls back to AI', async ({ page }) => {
    collectionId = await importLesson(page, `Hello, ${MISS}.`);
    const word = page.locator('article span.cursor-pointer', { hasText: MISS });
    await expect(word).toBeVisible();
    await word.click();

    const drawer = page.getByTestId('translation-drawer');
    await expect(drawer).toHaveClass(/translate-x-0/);
    await expect(drawer.getByText('nežinomas žodis', { exact: false })).toBeVisible();
    await expect(drawer.getByText('on-device')).toHaveCount(0);
    expect(modelCalls).toBe(1);
  });
});
