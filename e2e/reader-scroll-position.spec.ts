import { test, expect } from '@playwright/test';
import { apiUrl } from './api';

const TITLE = 'Scroll position (#777)';
const PARAGRAPH =
  'Die hond loop elke oggend saam met die kinders skool toe. Hulle stap verby die winkel en die kerk, en die son kom stadig op oor die berge.';

test.describe('reader scroll position (#777)', () => {
  let collectionId: string;

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.route('**/api/translate/gloss', (route) =>
      route.fulfill({ contentType: 'text/plain', body: 'gloss' }),
    );
    const col = await page.request.post(apiUrl('/api/collections'), {
      data: { title: TITLE, language: 'af' },
    });
    collectionId = (await col.json()).id;
    await page.request.post(apiUrl(`/api/collections/${collectionId}/lessons`), {
      data: { title: 'Les 1', textContent: Array(24).fill(PARAGRAPH).join('\n\n') },
    });
  });

  test.afterEach(async ({ page }) => {
    await page.request.delete(apiUrl(`/api/collections/${collectionId}`));
  });

  test('a word lookup keeps the paragraphs and the scroll position', async ({ page }) => {
    // Open the lesson from its collection, as a learner does: a client-side navigation.
    await page.goto(`/collection/${collectionId}`);
    await page.locator('a[href^="/read/"]').first().click();
    const scroller = page.getByTestId('reader-scroll');
    await expect(scroller.locator('article p').first()).toBeVisible();

    await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
      (window as unknown as { firstBlock: Element }).firstBlock = el.querySelector('article p')!;
    });
    const before = await scroller.evaluate((el) => el.scrollTop);
    expect(before).toBeGreaterThan(0);

    const word = scroller.locator('article p').last().getByRole('button', { name: /hond/ });
    await word.click();
    await expect(page.getByTestId('translation-drawer')).toContainText('hond');

    const blockKept = await page.evaluate(
      () => (window as unknown as { firstBlock: Element }).firstBlock.isConnected,
    );
    expect(blockKept).toBe(true);
    expect(await scroller.evaluate((el) => el.scrollTop)).toBe(before);
  });

  test('leaving the reader keeps the position the reader scrolled to', async ({ page }) => {
    // Open the lesson from its collection, as a learner does: a client-side navigation.
    await page.goto(`/collection/${collectionId}`);
    await page.locator('a[href^="/read/"]').first().click();
    const scroller = page.getByTestId('reader-scroll');
    await expect(scroller.locator('article p').first()).toBeVisible();
    const lessonId = page.url().split('/read/')[1];

    await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    const scrolled = await scroller.evaluate((el) => el.scrollTop);
    expect(scrolled).toBeGreaterThan(0);

    // The reader's own back button is a client-side navigation that unmounts the
    // reader while its throttled progress write is still pending. The flush must
    // send the position the learner actually scrolled to, not 0 from a detached
    // container.
    await page.getByTestId('reader-back').click();
    await expect(scroller).toBeHidden();

    await expect
      .poll(async () => {
        const res = await page.request.get(apiUrl(`/api/lessons/${lessonId}?language=af`));
        return res.ok() ? (await res.json()).progress_scrollPosition : null;
      })
      .toBeGreaterThanOrEqual(scrolled);
  });
});
