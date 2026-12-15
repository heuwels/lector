import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { apiUrl } from './api';

// Offline web app, phase 1 (#682). The service worker registers only in a
// production build, so the reload case runs against the Docker image
// (E2E_EXTERNAL_SERVER). The queue case needs no service worker and runs in both.
test.use({ serviceWorkers: 'allow' });

const externalServer = !!process.env.E2E_EXTERNAL_SERVER;

function uniqueWord(prefix: string): string {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  let suffix = '';
  for (let i = 0; i < 6; i += 1) suffix += letters[Math.floor(Math.random() * letters.length)];
  return `${prefix}${suffix}`;
}

async function createLesson(request: APIRequestContext, text: string) {
  const colRes = await request.post(apiUrl('/api/collections'), {
    data: { title: 'Offline Test', language: 'af' },
  });
  const { id: collectionId } = await colRes.json();
  await request.post(apiUrl(`/api/collections/${collectionId}/lessons`), {
    data: { title: 'Aflyn', textContent: text },
  });
  const lessons = await (
    await request.get(apiUrl(`/api/collections/${collectionId}/lessons`))
  ).json();
  return { collectionId: collectionId as string, lessonId: lessons[0].id as string };
}

async function serverWordStates(request: APIRequestContext): Promise<Record<string, string>> {
  return (await request.get(apiUrl('/api/known-words?language=af'))).json();
}

function wordButton(page: Page, word: string) {
  return page.getByRole('button', { name: `Look up ${word}` });
}

async function hasSnapshot(page: Page, kind: string, id: string): Promise<boolean> {
  return page.evaluate(
    async ([snapshotKind, snapshotId]) => {
      const databases = await indexedDB.databases();
      if (!databases.some((d) => d.name === 'lector-offline')) return false;
      return new Promise<boolean>((resolve) => {
        const open = indexedDB.open('lector-offline');
        open.onerror = () => resolve(false);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('snapshots')) {
            db.close();
            resolve(false);
            return;
          }
          const get = db
            .transaction('snapshots')
            .objectStore('snapshots')
            .get(JSON.stringify(['local', snapshotKind, snapshotId]));
          get.onsuccess = () => {
            db.close();
            resolve(get.result !== undefined);
          };
          get.onerror = () => {
            db.close();
            resolve(false);
          };
        };
      });
    },
    [kind, id],
  );
}

async function pageIsCached(page: Page, path: string): Promise<boolean> {
  return page.evaluate(async (target) => {
    for (const name of await caches.keys()) {
      if (!name.startsWith('lector-pages-')) continue;
      const cache = await caches.open(name);
      if (await cache.match(target, { ignoreVary: true })) return true;
    }
    return false;
  }, path);
}

test.describe('Offline reading', () => {
  let collectionId: string | undefined;

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  test.afterEach(async ({ context, request }) => {
    await context.setOffline(false);
    if (collectionId) await request.delete(apiUrl(`/api/collections/${collectionId}`));
    collectionId = undefined;
  });

  test('reloads an opened lesson with no connection and keeps word colours', async ({
    page,
    context,
    request,
  }) => {
    test.skip(!externalServer, 'The service worker registers only in a production build.');

    const known = uniqueWord('bekend');
    const fresh = uniqueWord('nuut');
    await request.post(apiUrl('/api/known-words'), {
      data: { updates: [{ word: known, state: 'known' }], language: 'af' },
    });
    const lesson = await createLesson(request, `Ons lees ${known} en ${fresh} vandag.`);
    collectionId = lesson.collectionId;
    const path = `/read/${lesson.lessonId}`;

    await page.goto(path);
    await expect(wordButton(page, known)).toHaveAttribute('data-word-state', 'known');
    await expect(wordButton(page, fresh)).toHaveAttribute('data-word-state', 'new');

    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, {
      timeout: 30_000,
    });
    await expect.poll(() => pageIsCached(page, path), { timeout: 30_000 }).toBe(true);
    await expect.poll(() => hasSnapshot(page, 'lesson', lesson.lessonId)).toBe(true);
    await expect.poll(() => hasSnapshot(page, 'known-words', 'af')).toBe(true);

    await context.setOffline(true);
    await page.reload();

    await expect(page.getByTestId('offline-banner')).toHaveText('Offline: changes will sync');
    await expect(wordButton(page, known)).toHaveAttribute('data-word-state', 'known');
    await expect(wordButton(page, fresh)).toHaveAttribute('data-word-state', 'new');
  });

  test('marks a word known with no connection and sends it when the connection returns', async ({
    page,
    context,
    request,
  }) => {
    const word = uniqueWord('woord');
    const lesson = await createLesson(request, `Die ${word} staan hier.`);
    collectionId = lesson.collectionId;

    await page.goto(`/read/${lesson.lessonId}`);
    const target = wordButton(page, word);
    await expect(target).toHaveAttribute('data-word-state', 'new');

    await context.setOffline(true);
    await expect(page.getByTestId('offline-banner')).toHaveText('Offline: changes will sync');

    await target.click();
    const drawer = page.getByTestId('translation-drawer');
    await expect(drawer).toHaveClass(/translate-x-0/);
    await drawer.getByTestId('mark-word-known').click();

    await expect(target).toHaveAttribute('data-word-state', 'known');
    await expect(page.getByText('Could not mark the word as known')).toHaveCount(0);
    expect((await serverWordStates(request))[word]).toBeUndefined();

    await context.setOffline(false);

    await expect
      .poll(async () => (await serverWordStates(request))[word], { timeout: 30_000 })
      .toBe('known');
    const rows = await (
      await request.get(apiUrl(`/api/vocab?language=af&text=${encodeURIComponent(word)}`))
    ).json();
    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBe('known');
    await expect(page.getByTestId('offline-banner')).toHaveCount(0);
  });
});
