import { test, expect, type Page } from '@playwright/test';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { apiUrl } from './api';

const TITLE = 'E2E Vlak';
const TEXT = 'Die kat slaap. Die hond slaap.';
const RATING = {
  level: 'B1',
  grammar: { level: 'A2', note: 'Short main clauses.' },
  vocabulary: { level: 'B1', note: 'Everyday words.' },
  passages: ['B1'],
};

async function cleanUp(page: Page) {
  const res = await page.request.get(apiUrl('/api/collections?language=af'));
  for (const collection of await res.json()) {
    if (collection.title.startsWith(TITLE)) {
      await page.request.delete(apiUrl(`/api/collections/${collection.id}?language=af`));
    }
  }
  for (const key of ['llmProvider', 'openaiUrl', 'openaiModel']) {
    await page.request.delete(apiUrl(`/api/settings/${key}`));
  }
  await page.request.post(apiUrl('/api/llm-status/reset'));
}

async function importByPaste(page: Page, title: string) {
  await page.goto('/');
  await page.getByTestId('library-import').click();
  await page.getByRole('button', { name: 'Paste Text' }).click();
  await page.getByPlaceholder('Article or text title').fill(title);
  await page.getByPlaceholder(/Paste your .* text here/).fill(TEXT);
  await page.getByRole('button', { name: 'Save to Library' }).click();
}

const card = (page: Page, title: string) =>
  page.locator('a[href^="/collection/"]').filter({ hasText: title });

test.describe('Reading level', () => {
  test.beforeEach(async ({ page }) => cleanUp(page));
  test.afterEach(async ({ page }) => cleanUp(page));

  test('shows known-word coverage with no LLM, and updates it when a word becomes known', async ({
    page,
  }) => {
    const words = ['die', 'kat', 'slaap', 'hond'];
    const setWords = (state: string, list: string[]) =>
      page.request.post(apiUrl('/api/known-words'), {
        data: { language: 'af', updates: list.map((word) => ({ word, state })) },
      });
    expect((await setWords('new', words)).ok()).toBe(true);

    await importByPaste(page, TITLE);
    await expect(card(page, TITLE)).toContainText('0% of words known · 4 new');

    expect((await setWords('known', ['die', 'kat'])).ok()).toBe(true);
    await page.reload();
    await expect(card(page, TITLE)).toContainText('50% of words known · 2 new');

    await card(page, TITLE).click();
    await expect(page.getByTestId('difficulty-panel')).toContainText('50% of words known · 2 new');
    await expect(page.getByTestId('analyse-level')).toHaveCount(0);
    await setWords('new', words);
  });

  test.describe('with an LLM', () => {
    test.skip(!!process.env.E2E_EXTERNAL_SERVER, 'The container cannot reach the stub LLM');

    let server: Server;
    let healthy: boolean;

    test.beforeEach(async ({ page }) => {
      healthy = true;
      server = createServer((req, res) => {
        req.resume();
        req.on('end', () => {
          res.writeHead(healthy ? 200 : 400, { 'Content-Type': 'application/json' });
          const message = { role: 'assistant', content: JSON.stringify(RATING) };
          res.end(JSON.stringify({ choices: [{ message, finish_reason: 'stop' }] }));
        });
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const settings = {
        llmProvider: 'openai',
        openaiUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        openaiModel: 'stub',
      };
      for (const [key, value] of Object.entries(settings)) {
        const res = await page.request.put(apiUrl(`/api/settings/${key}`), { data: { value } });
        expect(res.ok()).toBe(true);
      }
      await page.request.post(apiUrl('/api/llm-status/reset'));
    });

    test.afterEach(() => {
      server.close();
      server.closeAllConnections();
    });

    test('rates an import and explains the level on the collection page', async ({ page }) => {
      await importByPaste(page, TITLE);
      await expect(card(page, TITLE).getByTestId('cefr-level')).toHaveText('B1', {
        timeout: 15_000,
      });
      await card(page, TITLE).click();
      const panel = page.getByTestId('difficulty-panel');
      await expect(panel).toContainText('Grammar: A2');
      await expect(panel).toContainText('Short main clauses.');
      await expect(panel).toContainText('Vocabulary: B1');
    });

    test('keeps the import when the LLM fails, and rates it on a retry', async ({ page }) => {
      healthy = false;
      await importByPaste(page, TITLE);
      await expect(card(page, TITLE)).toBeVisible();
      await card(page, TITLE).click();
      const panel = page.getByTestId('difficulty-panel');
      await expect(panel).toContainText('The AI could not rate this text.', { timeout: 15_000 });

      healthy = true;
      await page.getByTestId('analyse-level').click();
      await expect(panel.getByTestId('cefr-level')).toHaveText('B1', { timeout: 15_000 });
    });
  });
});
