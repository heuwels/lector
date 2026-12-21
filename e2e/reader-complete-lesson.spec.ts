import { test, expect, type Page } from '@playwright/test';
import { apiUrl } from './api';

const TITLE = 'E2E Complete Lesson';
const WORDS = ['gemsbokvlei', 'klipspringer', 'doringboom'];

async function setStates(page: Page, state: string) {
  const res = await page.request.post(apiUrl('/api/known-words'), {
    data: { language: 'af', updates: WORDS.map((word) => ({ word, state })) },
  });
  expect(res.ok()).toBeTruthy();
}

async function knownWords(page: Page): Promise<Record<string, string>> {
  return (await page.request.get(apiUrl('/api/known-words?language=af'))).json();
}

async function lessons(page: Page, collectionId: string) {
  const res = await page.request.get(apiUrl(`/api/collections/${collectionId}/lessons`));
  return (await res.json()) as Array<{
    id: string;
    title: string;
    completedAt: string | null;
    progress_percentComplete: number;
  }>;
}

test.describe('Complete lesson (#779)', () => {
  let collectionId: string;

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const col = await page.request.post(apiUrl('/api/collections'), {
      data: { title: TITLE, language: 'af' },
    });
    collectionId = (await col.json()).id;
    for (const title of ['Les 1', 'Les 2']) {
      await page.request.post(apiUrl(`/api/collections/${collectionId}/lessons`), {
        data: { title, textContent: 'Gemsbokvlei klipspringer doringboom.' },
      });
    }
    await setStates(page, 'new');
  });

  test.afterEach(async ({ page }) => {
    await setStates(page, 'new');
    await page.request.delete(apiUrl(`/api/collections/${collectionId}`));
  });

  test('a short lesson completes, marks its new words known, and opens the next lesson', async ({
    page,
  }) => {
    const [first, second] = await lessons(page, collectionId);
    await page.goto(`/read/${first.id}`);

    const complete = page.getByTestId('complete-lesson');
    await expect(page.getByTestId('complete-lesson-hint')).toContainText('3 new words');
    await complete.click();

    await page.waitForURL(`**/read/${second.id}`);
    const states = await knownWords(page);
    for (const word of WORDS) expect(states[word]).toBe('known');

    const [done] = await lessons(page, collectionId);
    expect(done.completedAt).not.toBeNull();
    expect(done.progress_percentComplete).toBe(100);
  });

  test('the last lesson returns to its collection, and the lesson stays complete after a scroll', async ({
    page,
  }) => {
    const [, last] = await lessons(page, collectionId);
    await page.goto(`/read/${last.id}`);
    await page.getByTestId('complete-lesson').click();
    await page.waitForURL(`**/collection/${collectionId}`);

    const progress = await page.request.put(
      apiUrl(`/api/lessons/${last.id}/progress?language=af`),
      {
        data: { scrollPosition: 0, percentComplete: 0 },
      },
    );
    expect(progress.ok()).toBeTruthy();

    await page.reload();
    const row = page.locator(`a[href="/read/${last.id}"]`);
    await expect(row).toContainText('Re-read');
  });
});
