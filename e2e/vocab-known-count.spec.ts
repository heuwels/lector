import { test, expect, Page } from '@playwright/test';
import { apiUrl } from './api';

// The Known tile on the vocab page and the count in the language menu read one
// source. A bulk "Mark remaining as known" writes knownWords only, so the
// vocab list stays short while both figures rise.

/** Letters only: the Afrikaans tokenizer splits a word at a digit. */
function letterSuffix(): string {
  return Date.now()
    .toString()
    .split('')
    .map((d) => String.fromCharCode(97 + Number(d)))
    .join('');
}

async function badgeCount(page: Page): Promise<number> {
  const title = await page.locator('[title^="Words known:"]').first().getAttribute('title');
  return Number(title?.replace('Words known:', '').trim());
}

async function knownTile(page: Page): Promise<number> {
  return Number(await page.getByTestId('vocab-known-count').textContent());
}

test.describe('Vocab page Known count', () => {
  test('matches the language menu after a bulk mark and after a mark on the vocab page', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const s = letterSuffix();
    const words = ['telhond', 'telkat', 'telvis', 'telbok', 'telmuis'].map((w) => `${w}${s}`);

    const col = await page.request.post(apiUrl('/api/collections'), {
      data: { title: `E2E Known Count ${s}`, language: 'af' },
    });
    const { id: collectionId } = await col.json();
    await page.request.post(apiUrl(`/api/collections/${collectionId}/lessons`), {
      data: { title: 'Tel', textContent: `${words.join(' ')}.` },
    });
    const [lesson] = await (
      await page.request.get(apiUrl(`/api/collections/${collectionId}/lessons`))
    ).json();

    // One saved entry at level1, so the vocab page has a row to mark.
    const saved = await page.request.post(apiUrl('/api/vocab'), {
      data: {
        text: words[0],
        type: 'word',
        sentence: `${words.join(' ')}.`,
        translation: 'count dog',
        state: 'level1',
        language: 'af',
      },
    });
    expect(saved.ok()).toBeTruthy();

    try {
      await page.goto(`/read/${lesson.id}`);
      await page.getByTestId('mark-remaining-known').click({ timeout: 10000 });
      await expect(page.getByTestId('mark-remaining-known-count')).toHaveText('4 new words');
      const written = page.waitForResponse(
        (r) => r.url().includes('/api/known-words') && r.request().method() === 'POST',
      );
      await page.getByTestId('mark-remaining-known-confirm').click();
      expect((await written).ok()).toBeTruthy();

      await page.goto('/vocab');
      await expect(page.getByTestId('vocab-known-count')).toBeVisible({ timeout: 10000 });
      await expect.poll(() => badgeCount(page)).toBeGreaterThan(0);
      expect(await knownTile(page)).toBe(await badgeCount(page));
      // The bulk words have no vocab row, so the note explains the short list.
      await expect(page.getByTestId('vocab-known-note')).toContainText('saved entries');

      // A mark on the vocab page moves both figures without a reload.
      const before = await knownTile(page);
      await page.getByPlaceholder('Search words, translations, or sentences...').fill(words[0]);
      await page.locator('tbody input[type="checkbox"]').first().check();
      await page.getByRole('button', { name: /Mark as Known/ }).click();
      await expect.poll(() => knownTile(page)).toBe(before + 1);
      await expect.poll(() => badgeCount(page)).toBe(before + 1);
    } finally {
      await page.request.delete(apiUrl(`/api/collections/${collectionId}`));
      const rows = await (
        await page.request.get(apiUrl(`/api/vocab?language=af&text=${words[0]}`))
      ).json();
      for (const row of rows) await page.request.delete(apiUrl(`/api/vocab/${row.id}`));
    }
  });
});
