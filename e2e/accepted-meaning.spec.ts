import { test, expect, Page, Route } from '@playwright/test';
import { apiUrl } from './api';

/**
 * E2E for issue #621. A word with an on-device dictionary entry keeps an accepted AI
 * translation. The drawer shows the dictionary entry, the AI translation and a free text
 * entry as a radio selection. An accept action (a level or Known) saves the selected one.
 */
const TITLE = 'Accepted Meaning Test';
const AI_MEANING = 'the dog by the door';

async function vocabTranslation(page: Page): Promise<string | null> {
  const res = await page.request.get(apiUrl('/api/vocab?language=af'));
  const entries = (await res.json()) as Array<{ text: string; translation: string }>;
  return entries.find((entry) => entry.text === 'hond')?.translation ?? null;
}

async function removeTestData(page: Page) {
  const cols = await (await page.request.get(apiUrl('/api/collections'))).json();
  for (const col of cols) {
    if (col.title === TITLE) await page.request.delete(apiUrl(`/api/collections/${col.id}`));
  }
  const vocab = await (await page.request.get(apiUrl('/api/vocab?language=af'))).json();
  for (const entry of vocab) {
    if (entry.text === 'hond') await page.request.delete(apiUrl(`/api/vocab/${entry.id}`));
  }
}

test.describe('accepted meaning for a dictionary word (#621)', () => {
  let translateCalls = 0;

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    translateCalls = 0;
    await page.route('**/api/translate', async (route: Route) => {
      translateCalls++;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ translation: AI_MEANING, partOfSpeech: 'noun' }),
      });
    });
    await removeTestData(page);
    const col = await page.request.post(apiUrl('/api/collections'), {
      data: { title: TITLE, language: 'af' },
    });
    const { id } = await col.json();
    await page.request.post(apiUrl(`/api/collections/${id}/lessons`), {
      data: { title: 'Les 1', textContent: 'Die hond is by die deur.' },
    });
    const lessons = await (await page.request.get(apiUrl(`/api/collections/${id}/lessons`))).json();
    await page.goto(`/read/${lessons[0].id}`);
    await page.waitForLoadState('networkidle');
  });

  test.afterEach(async ({ page }) => {
    await removeTestData(page);
  });

  test('a late context translation cannot replace another word’s selected meaning', async ({
    page,
  }) => {
    const drawer = page.getByTestId('translation-drawer');
    const aiOption = drawer.getByTestId('meaning-option-ai');
    const inContext = drawer.getByRole('button', { name: 'In context' });
    const pending = Promise.withResolvers<Route>();
    await page.route('**/api/translate', (route) => pending.resolve(route), { times: 1 });

    await page.locator('article span.cursor-pointer', { hasText: /^deur$/ }).click();
    await inContext.click();
    const door = await pending.promise;

    await page.locator('article span.cursor-pointer', { hasText: /^hond$/ }).click();
    await inContext.click();
    await expect(aiOption).toContainText(AI_MEANING);

    await door.fulfill({ json: { translation: 'the door', partOfSpeech: 'noun' } });
    await page.waitForLoadState('networkidle');
    await expect(aiOption).toContainText(AI_MEANING);
    await expect(aiOption.getByRole('radio')).toBeChecked();
  });

  test('an accepted AI translation stays next to the dictionary entry', async ({ page }) => {
    const word = page.locator('article span.cursor-pointer', { hasText: /^hond$/ });
    const drawer = page.getByTestId('translation-drawer');
    const dictionaryOption = drawer.getByTestId('meaning-option-dictionary');
    const aiOption = drawer.getByTestId('meaning-option-ai');
    const customInput = drawer.getByTestId('meaning-custom-input');

    // The dictionary answers the first lookup, and it is the selected meaning.
    await word.click();
    await expect(drawer.getByText('on-device')).toBeVisible({ timeout: 5000 });
    // With one meaning there is nothing to select, so only the free text entry shows.
    await expect(dictionaryOption).toHaveCount(0);
    await expect(aiOption).toHaveCount(0);
    await expect(customInput).toHaveValue('');

    // The AI translation arrives next to the dictionary entry and becomes the selection.
    await drawer.getByRole('button', { name: 'In context' }).click();
    await expect(aiOption).toContainText(AI_MEANING);
    await expect(aiOption.getByRole('radio')).toBeChecked();
    await expect(dictionaryOption).toBeVisible();
    const dictionaryMeaning = await dictionaryOption.locator('span.line-clamp-3').innerText();
    expect(translateCalls).toBe(1);

    // A level accepts the selected meaning.
    await drawer.getByRole('button', { name: 'Save at learning level 1' }).click();
    await expect.poll(() => vocabTranslation(page), { timeout: 5000 }).toBe(AI_MEANING);
    await expect
      .poll(
        async () => {
          const res = await page.request.get(
            apiUrl('/api/dictionary/lookup?word=hond&language=af'),
          );
          const data = await res.json();
          return [data.entry?.source, data.learned?.senses?.[0]?.gloss];
        },
        { timeout: 5000 },
      )
      .toEqual(['dict', AI_MEANING]);

    // The next lookup shows the accepted AI translation with no AI call.
    await page.reload();
    await page.waitForLoadState('networkidle');
    await word.click();
    await expect(aiOption).toContainText(AI_MEANING);
    await expect(aiOption.getByRole('radio')).toBeChecked();
    await expect(dictionaryOption).toBeVisible();
    expect(translateCalls).toBe(1);

    // On a saved word, a change of the selection saves the meaning at once.
    await dictionaryOption.getByRole('radio').check();
    await expect.poll(() => vocabTranslation(page), { timeout: 5000 }).toBe(dictionaryMeaning);

    // Free text is the third option. A digit in it is text and not a level shortcut.
    await customInput.fill('my dog 2');
    await customInput.press('Enter');
    await expect.poll(() => vocabTranslation(page), { timeout: 5000 }).toBe('my dog 2');

    await page.reload();
    await page.waitForLoadState('networkidle');
    await word.click();
    await expect(customInput).toHaveValue('my dog 2');
    await expect(drawer.getByTestId('meaning-option-custom').getByRole('radio')).toBeChecked();
    await expect(aiOption).toContainText(AI_MEANING);
    expect(translateCalls).toBe(1);
  });
});
