import { test, expect, type Page } from '@playwright/test';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { apiUrl } from './api';

const TITLE = 'E2E Simplify';
const PARAGRAPHS = [
  'Die bejaarde visserman het moeisaam na die hawe gestrompel.',
  'Daarna het hy sy verweerde bootjie losgemaak.',
];
// Long enough that the app does not take them for a summary.
const SIMPLE = [
  'Die ou man loop na die see en dit is ver en baie swaar.',
  'Hy vat sy boot en hy maak dit los.',
];

async function cleanUp(page: Page) {
  const res = await page.request.get(apiUrl('/api/collections?language=af'));
  for (const collection of await res.json()) {
    if (collection.title === TITLE) {
      await page.request.delete(apiUrl(`/api/collections/${collection.id}?language=af`));
    }
  }
  for (const key of [
    'llmProvider',
    'openaiUrl',
    'openaiModel',
    'anthropicApiKey',
    'claudeOauthToken',
    'anthropicAuthMode',
  ]) {
    await page.request.delete(apiUrl(`/api/settings/${key}`));
  }
  await page.request.post(apiUrl('/api/llm-status/reset'));
}

async function createLesson(
  page: Page,
  textContent = `# Die see\n\n${PARAGRAPHS.join('\n\n')}`,
): Promise<string> {
  const collection = await page.request.post(apiUrl('/api/collections'), {
    data: { title: TITLE, author: 'E2E', language: 'af' },
  });
  const { id: collectionId } = await collection.json();
  const lesson = await page.request.post(apiUrl(`/api/collections/${collectionId}/lessons`), {
    data: { title: TITLE, textContent, language: 'af' },
  });
  return (await lesson.json()).id;
}

test.describe('Simplify a lesson', () => {
  test.beforeEach(async ({ page }) => cleanUp(page));
  test.afterEach(async ({ page }) => cleanUp(page));

  test('offers nothing without an LLM', async ({ page }) => {
    await page.goto(`/read/${await createLesson(page)}`);
    await expect(page.getByTestId('reader-scroll')).toContainText(PARAGRAPHS[0]);
    await expect(page.getByTestId('simplify-button')).toHaveCount(0);
    await expect(page.getByTestId('simplify-bar')).toHaveCount(0);
  });

  test.describe('with an LLM', () => {
    test.skip(!!process.env.E2E_EXTERNAL_SERVER, 'The container cannot reach the stub LLM');

    let server: Server;
    let healthy: boolean;

    test.beforeEach(async ({ page }) => {
      healthy = true;
      server = createServer((req, res) => {
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          const prompt = JSON.parse(body || '{}').messages?.[0]?.content ?? '';
          const ids = [...prompt.matchAll(/<paragraph id="(\d+)">/g)].map((match) => match[1]);
          const answer = Object.fromEntries(
            ids.map((id, i) => [
              id,
              prompt.includes('Paragraaf') ? `Kort sin ${id}. ${'kort '.repeat(60)}` : SIMPLE[i],
            ]),
          );
          res.writeHead(healthy ? 200 : 400, { 'Content-Type': 'application/json' });
          const message = { role: 'assistant', content: JSON.stringify(answer) };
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

    test('swaps the full text and one paragraph, and keeps the choice after a reload', async ({
      page,
    }) => {
      await page.goto(`/read/${await createLesson(page)}`);
      const reader = page.getByTestId('reader-scroll');
      await page.getByTestId('simplify-button').click();
      await expect(reader).toContainText(SIMPLE[0], { timeout: 15_000 });
      await expect(reader).not.toContainText(PARAGRAPHS[0]);
      await expect(page.getByTestId('simplify-coverage')).toContainText('of words known');
      await expect(page.getByTestId('simplify-ai-note')).toContainText('May contain mistakes');

      const sections = page.getByTestId('reader-section');
      await expect(sections).toHaveCount(2);
      await sections.nth(1).getByTestId('section-toggle').click();
      await expect(reader).toContainText(PARAGRAPHS[1]);
      await expect(reader).toContainText(SIMPLE[0]);
      await expect(reader).not.toContainText(SIMPLE[1]);
      await sections.nth(1).getByTestId('section-toggle').click();
      await expect(reader).toContainText(SIMPLE[1]);

      await page.reload();
      await expect(reader).toContainText(SIMPLE[0]);

      await page.getByTestId('version-original').click();
      await expect(reader).toContainText(PARAGRAPHS[0]);
      await expect(reader).toContainText(PARAGRAPHS[1]);
      await expect(reader).not.toContainText(SIMPLE[0]);
      await expect(page.getByTestId('version-original')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('simplify-ai-note')).toHaveCount(0);
    });

    test('saves a word of the simplified text with its simplified sentence', async ({ page }) => {
      await page.goto(`/read/${await createLesson(page)}`);
      await page.getByTestId('simplify-button').click();
      const section = page.getByTestId('reader-section').first();
      await expect(section).toContainText(SIMPLE[0], { timeout: 15_000 });

      const save = page.waitForRequest(
        (request) => request.method() === 'POST' && request.url().includes('/api/vocab'),
      );
      await section.getByRole('button', { name: 'Look up see' }).click();
      await page.keyboard.press('k');
      expect((await save).postDataJSON().sentence).toBe(SIMPLE[0]);
    });

    test('keeps the original after a failure, and continues on a retry', async ({ page }) => {
      healthy = false;
      await page.goto(`/read/${await createLesson(page)}`);
      const reader = page.getByTestId('reader-scroll');
      await page.getByTestId('simplify-button').click();
      await expect(page.getByTestId('simplify-bar')).toContainText('could not simplify', {
        timeout: 15_000,
      });
      await expect(reader).toContainText(PARAGRAPHS[0]);

      healthy = true;
      await page.getByTestId('simplify-again').click();
      await expect(reader).toContainText(SIMPLE[0], { timeout: 15_000 });
    });

    test('takes a whole book in parts, from where the learner reads', async ({ page }) => {
      const book = Array.from({ length: 60 }, (_, i) => `Paragraaf ${i} ${'lank '.repeat(80)}`);
      await page.goto(`/read/${await createLesson(page, book.join('\n\n'))}`);
      const reader = page.getByTestId('reader-scroll');
      const line = (text: string) => reader.locator('p').filter({ hasText: text }).first();
      await line('Paragraaf 40 ').evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await expect(line('Paragraaf 40 ')).toBeInViewport();

      await page.getByTestId('simplify-button').click();
      await expect(line('Kort sin 41.')).toBeInViewport({ timeout: 15_000 });
      await expect(reader).toContainText('Paragraaf 30 ');
      await page.getByTestId('version-original').click();
      await expect(reader).toContainText('Paragraaf 41 ');
      await expect(line('Paragraaf 40 ').or(line('Paragraaf 41 ')).first()).toBeInViewport();

      await page.getByTestId('version-simplified').click();
      await expect(page.getByTestId('simplify-again')).toHaveText('Simplify more');
      await page.getByTestId('simplify-again').click();
      await expect(reader).toContainText('Kort sin 0.', { timeout: 15_000 });
      await expect(line('Kort sin 41.')).toBeInViewport();
    });

    test('shows the action label on a wide screen and only its icon on a phone', async ({
      page,
    }) => {
      const book = Array.from({ length: 60 }, (_, i) => `Paragraaf ${i} ${'lank '.repeat(80)}`);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/read/${await createLesson(page, book.join('\n\n'))}`);
      await page.getByTestId('simplify-button').click();

      const action = page.getByTestId('simplify-again');
      await expect(action).toContainText('Simplify more', { timeout: 15_000 });
      // `sr-only` leaves a 1px box, so measure it instead of asking for hidden.
      const labelWidth = () =>
        action.locator('span').evaluate((el) => el.getBoundingClientRect().width);
      expect(await labelWidth()).toBeLessThanOrEqual(1);
      await expect(action.locator('svg')).toBeVisible();
      const barOverflows = await page
        .getByTestId('simplify-bar')
        .evaluate((el) => el.scrollWidth > el.clientWidth + 1);
      expect(barOverflows).toBe(false);

      await page.setViewportSize({ width: 1280, height: 900 });
      expect(await labelWidth()).toBeGreaterThan(1);
    });

    test('keeps the player and the timed original of a YouTube lesson', async ({ page }) => {
      const res = await page.request.post(apiUrl('/api/import/youtube'), {
        data: {
          url: 'https://www.youtube.com/watch?v=vid00000010',
          languageCode: 'af',
          kind: 'standard',
        },
      });
      const { lessonId, collectionId } = await res.json();
      try {
        await page.goto(`/read/${lessonId}`);
        await expect(page.getByTestId('transcript-segment')).toHaveCount(3);
        await page.getByTestId('simplify-button').click();
        await expect(page.getByTestId('reader-scroll')).toContainText(SIMPLE[0], {
          timeout: 15_000,
        });
        await expect(page.getByTestId('yt-player')).toBeVisible();
        await expect(page.getByTestId('transcript-segment')).toHaveCount(0);
        await page.getByTestId('version-original').click();
        await expect(page.getByTestId('transcript-segment')).toHaveCount(3);
      } finally {
        await page.request.delete(apiUrl(`/api/collections/${collectionId}`));
      }
    });

    test('an edit of the original removes the simplified version', async ({ page }) => {
      await page.goto(`/read/${await createLesson(page)}`);
      await page.getByTestId('simplify-button').click();
      const reader = page.getByTestId('reader-scroll');
      await expect(reader).toContainText(SIMPLE[0], { timeout: 15_000 });
      await expect(page.getByTestId('edit-text-button')).toHaveCount(0);

      await page.getByTestId('version-original').click();
      await page.getByTestId('edit-text-button').click();
      await expect(reader).toContainText('Lector removes the simplified version');
      await page.getByTestId('edit-text-textarea').fill('Nuwe teks.');
      await page.getByTestId('edit-text-save').click();
      await expect(reader).toContainText('Nuwe teks.');
      await expect(page.getByTestId('simplify-bar')).toHaveCount(0);
      await expect(page.getByTestId('simplify-button')).toBeVisible();
    });
  });
});
