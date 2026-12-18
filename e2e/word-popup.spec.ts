import { test, expect, Page, Locator } from '@playwright/test';
import { apiUrl } from './api';

/**
 * The word popup on a small screen (below 1024px), the drawer behind it, and
 * the setting that turns the popup off. The words are not in the dictionary,
 * so every gloss comes from the stub below.
 */

const TITLE = 'Word Popup Test';
const PHONE = { width: 412, height: 915 };
const OPENING = 'Zorbel flimtrap gnarvel plontik wesker.';
const TEST_WORDS = ['zorbel', 'flimtrap', 'gnarvel', 'plontik', 'wesker'];

async function stubGloss(page: Page) {
  await page.route('**/api/translate/gloss', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    await route.fulfill({
      status: 200,
      contentType: 'text/plain',
      body: `[translated: ${body.word}]`,
    });
  });
  await page.route('**/api/translate', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ translation: `[translated: ${body.word}]`, partOfSpeech: 'noun' }),
    });
  });
}

async function cleanUp(page: Page) {
  const res = await page.request.get(apiUrl('/api/collections'));
  for (const collection of await res.json()) {
    if (collection.title === TITLE) {
      await page.request.delete(apiUrl(`/api/collections/${collection.id}`));
    }
  }
  for (const text of TEST_WORDS) {
    const vocabRes = await page.request.get(apiUrl(`/api/vocab?text=${text}`));
    if (!vocabRes.ok()) continue;
    for (const entry of await vocabRes.json()) {
      await page.request.delete(apiUrl(`/api/vocab/${entry.id}`));
    }
  }
}

/** A lesson with one paragraph of unknown words, and filler to scroll through. */
async function seedLesson(page: Page): Promise<string> {
  const colRes = await page.request.post(apiUrl('/api/collections'), {
    data: { title: TITLE, language: 'af' },
  });
  const { id: collectionId } = await colRes.json();
  const filler = Array.from({ length: 40 }, () => 'Die kat slaap onder die boom.').join('\n\n');
  await page.request.post(apiUrl(`/api/collections/${collectionId}/lessons`), {
    data: { title: 'Hoofstuk 1', textContent: `${OPENING}\n\n${filler}` },
  });
  const lessonsRes = await page.request.get(apiUrl(`/api/collections/${collectionId}/lessons`));
  const lessons = await lessonsRes.json();
  return lessons[0].id;
}

async function openLesson(page: Page, lessonId: string) {
  await page.goto(`/read/${lessonId}`);
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('flimtrap')).toBeVisible({ timeout: 10000 });
}

function readerWords(page: Page): Locator {
  return page.locator('article [data-testid="reader-word"]');
}

/** Attach a screenshot to the HTML report, as proof for the PR. */
async function attachScreenshot(page: Page, name: string) {
  // The drawer slides in for 300 ms.
  await page.waitForTimeout(400);
  await test.info().attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

/** Wait for the gloss, so that a level key or a level button has a translation to save. */
async function expectGloss(popup: Locator, word: string) {
  await expect(popup.getByRole('heading', { name: word })).toBeVisible({ timeout: 5000 });
  await expect(popup.getByTestId('word-popup-gloss')).toContainText(`[translated: ${word}]`, {
    timeout: 5000,
  });
  await expect(popup).toHaveCSS('opacity', '1');
}

test.describe('Word popup on a phone', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: PHONE });

  let lessonId: string;

  test.beforeEach(async ({ page }) => {
    await stubGloss(page);
    await cleanUp(page);
    lessonId = await seedLesson(page);
    await openLesson(page, lessonId);
  });

  test.afterEach(async ({ page }) => {
    await cleanUp(page);
  });

  test('a tap opens the popup next to the word, not the drawer', async ({ page }) => {
    const word = readerWords(page).nth(1);
    await word.tap();

    const popup = page.getByTestId('word-popup');
    await expectGloss(popup, 'flimtrap');
    await expect(popup.getByTestId('word-level-1')).toBeVisible();
    await expect(popup.getByTestId('mark-word-known')).toBeVisible();
    await expect(popup.getByTestId('ignore-word')).toBeVisible();
    await expect(page.getByTestId('translation-drawer')).toHaveCount(0);

    const wordBox = await word.boundingBox();
    const popupBox = await popup.boundingBox();
    if (!wordBox || !popupBox) throw new Error('no box');
    expect(popupBox.y).toBeGreaterThanOrEqual(wordBox.y + wordBox.height);
    expect(popupBox.x + popupBox.width).toBeLessThanOrEqual(PHONE.width);
    await attachScreenshot(page, 'mobile-popup');
  });

  test('All details opens the full drawer for the same word', async ({ page }) => {
    await readerWords(page).nth(1).tap();
    const popup = page.getByTestId('word-popup');
    await expectGloss(popup, 'flimtrap');

    await popup.getByTestId('word-popup-details').tap();

    const drawer = page.getByTestId('translation-drawer');
    await expect(drawer).toHaveClass(/translate-x-0/, { timeout: 5000 });
    await expect(drawer.getByRole('heading').first()).toHaveText('flimtrap');
    await expect(drawer.getByText(OPENING)).toBeVisible();
    await expect(popup).toHaveCount(0);
    const drawerBox = await drawer.boundingBox();
    expect(drawerBox?.width).toBeGreaterThanOrEqual(PHONE.width - 1);
    await attachScreenshot(page, 'popup-to-drawer');

    // The drawer is for this lookup only. The next tap opens the popup again.
    await drawer.getByRole('button', { name: 'Close' }).tap();
    await expect(drawer).toHaveClass(/translate-x-full/);
    await readerWords(page).nth(2).tap();
    await expectGloss(popup, 'gnarvel');
  });

  test('a level button and a quick tap on the next word keep the next popup open', async ({
    page,
  }) => {
    await readerWords(page).nth(1).tap();
    const popup = page.getByTestId('word-popup');
    await expectGloss(popup, 'flimtrap');

    // One task, so the second tap lands well inside the 180 ms close delay.
    await page.evaluate(() => {
      document
        .querySelector<HTMLElement>('[data-testid="word-popup"] [data-testid="word-level-2"]')!
        .click();
      document.querySelectorAll<HTMLElement>('article [data-testid="reader-word"]')[2].click();
    });

    await expect(popup.getByRole('heading', { name: 'gnarvel' })).toBeVisible();
    await page.waitForTimeout(600);
    await expect(popup).toBeVisible();
    await expect(popup.getByRole('heading', { name: 'gnarvel' })).toBeVisible();
    await expect(readerWords(page).nth(1)).toHaveAttribute('data-word-state', 'level2');
  });

  test('a level key and a quick tap on the next word keep the next popup open', async ({
    page,
  }) => {
    await readerWords(page).nth(1).tap();
    const popup = page.getByTestId('word-popup');
    await expectGloss(popup, 'flimtrap');

    await page.evaluate(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
      document.querySelectorAll<HTMLElement>('article [data-testid="reader-word"]')[2].click();
    });

    await expect(popup.getByRole('heading', { name: 'gnarvel' })).toBeVisible();
    await page.waitForTimeout(600);
    await expect(popup).toBeVisible();
    await expect(readerWords(page).nth(1)).toHaveAttribute('data-word-state', 'level3');
  });

  test('a level key closes the popup', async ({ page }) => {
    await readerWords(page).nth(1).tap();
    const popup = page.getByTestId('word-popup');
    await expectGloss(popup, 'flimtrap');

    await page.keyboard.press('2');
    await expect(popup).toHaveCount(0);
    await expect(readerWords(page).nth(1)).toHaveAttribute('data-word-state', 'level2');
  });

  test('a tap on empty reader space closes the popup', async ({ page }) => {
    await readerWords(page).nth(1).tap();
    const popup = page.getByTestId('word-popup');
    await expectGloss(popup, 'flimtrap');

    const scroller = await page.locator('[data-reader-content]').boundingBox();
    const word = await readerWords(page).nth(0).boundingBox();
    if (!scroller || !word) throw new Error('no box');
    await page.touchscreen.tap(scroller.x + 4, word.y + word.height / 2);

    await expect(popup).toHaveCount(0);
    await expect(page.locator('[data-active-word]')).toHaveCount(0);
  });

  test('a short scroll moves the popup with the word, a long scroll closes it', async ({
    page,
  }) => {
    await readerWords(page).nth(1).tap();
    const popup = page.getByTestId('word-popup');
    await expectGloss(popup, 'flimtrap');
    const before = await popup.boundingBox();
    if (!before) throw new Error('no box');

    const scroller = page.locator('[data-reader-content]');
    await scroller.evaluate((el) => {
      el.scrollTop += 30;
    });
    await expect.poll(async () => (await popup.boundingBox())?.y ?? 0).toBeLessThan(before.y - 20);
    await expect(popup).toBeVisible();

    await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(popup).toHaveCount(0);
  });

  test('a lookup during the close fade shows the popup at once', async ({ page }) => {
    await readerWords(page).nth(1).tap();
    const popup = page.getByTestId('word-popup');
    await expectGloss(popup, 'flimtrap');

    const pointerEvents = await page.evaluate(async () => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await frame();
      await frame();
      document.querySelectorAll<HTMLElement>('article [data-testid="reader-word"]')[2].click();
      await frame();
      await frame();
      await frame();
      const element = document.querySelector('[data-testid="word-popup"]');
      return element ? getComputedStyle(element).pointerEvents : 'missing';
    });

    expect(pointerEvents).toBe('auto');
    await expectGloss(popup, 'gnarvel');
  });

  test('a rotation moves the popup to the word', async ({ page }) => {
    const word = readerWords(page).nth(1);
    await word.tap();
    const popup = page.getByTestId('word-popup');
    await expectGloss(popup, 'flimtrap');

    await page.setViewportSize({ width: 915, height: 412 });

    await expect
      .poll(async () => {
        const wordBox = await word.boundingBox();
        const popupBox = await popup.boundingBox();
        if (!wordBox || !popupBox) return false;
        const below = Math.abs(popupBox.y - (wordBox.y + wordBox.height + 8)) <= 2;
        const above = Math.abs(popupBox.y + popupBox.height - (wordBox.y - 8)) <= 2;
        return below || above;
      })
      .toBe(true);
  });

  test('the Drawer setting opens the drawer on a phone', async ({ page }) => {
    await page.goto('/settings');
    const section = page.getByTestId('word-lookup-settings');
    await section.scrollIntoViewIfNeeded();
    await expect(section.getByTestId('word-panel-style-popup')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await section.getByTestId('word-panel-style-drawer').tap();
    await expect(section.getByTestId('word-panel-style-drawer')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(await page.evaluate(() => localStorage.getItem('lector-word-panel-style'))).toBe(
      'drawer',
    );

    await openLesson(page, lessonId);
    await readerWords(page).nth(1).tap();

    const drawer = page.getByTestId('translation-drawer');
    await expect(drawer).toHaveClass(/translate-x-0/, { timeout: 5000 });
    await expect(drawer.getByRole('heading').first()).toHaveText('flimtrap');
    await expect(page.getByTestId('word-popup')).toHaveCount(0);
    await attachScreenshot(page, 'mobile-drawer-setting');
  });
});

test.describe('Word lookup on a desktop', () => {
  let lessonId: string;

  test.beforeEach(async ({ page }) => {
    await stubGloss(page);
    await cleanUp(page);
    lessonId = await seedLesson(page);
  });

  test.afterEach(async ({ page }) => {
    await cleanUp(page);
  });

  test('a laptop width opens the drawer, not the popup', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openLesson(page, lessonId);
    await readerWords(page).nth(1).click();

    const drawer = page.getByTestId('translation-drawer');
    await expect(drawer).toHaveClass(/translate-x-0/, { timeout: 5000 });
    await expect(drawer.getByRole('heading').first()).toHaveText('flimtrap');
    await expect(page.getByTestId('word-popup')).toHaveCount(0);
    await attachScreenshot(page, 'desktop-drawer');
  });

  test('1024px is a desktop and 1023px is a small screen', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    await openLesson(page, lessonId);
    await readerWords(page).nth(1).click();
    await expect(page.getByTestId('translation-drawer')).toHaveClass(/translate-x-0/, {
      timeout: 5000,
    });
    await expect(page.getByTestId('word-popup')).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.setViewportSize({ width: 1023, height: 800 });
    await readerWords(page).nth(2).click();
    const popup = page.getByTestId('word-popup');
    await expectGloss(popup, 'gnarvel');
  });
});
