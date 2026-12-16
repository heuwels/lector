import { createHash } from 'node:crypto';
import { test, expect, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';
import { apiUrl } from './api';

// Offline web app, phase 1 (#682). The service worker registers only in a
// production build, so the cases that load a page with no connection run
// against the Docker image (E2E_EXTERNAL_SERVER). The queue cases need no
// service worker and run in both.
test.use({ serviceWorkers: 'allow' });

const externalServer = !!process.env.E2E_EXTERNAL_SERVER;
const NO_WORKER = 'The service worker registers only in a production build.';

function uniqueWord(prefix: string): string {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  let suffix = '';
  for (let i = 0; i < 6; i += 1) suffix += letters[Math.floor(Math.random() * letters.length)];
  return `${prefix}${suffix}`;
}

async function createLesson(request: APIRequestContext, text: string, title = 'Offline Test') {
  const colRes = await request.post(apiUrl('/api/collections'), {
    data: { title, language: 'af' },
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

async function serverVocabRows(request: APIRequestContext, word: string) {
  return (
    await request.get(apiUrl(`/api/vocab?language=af&text=${encodeURIComponent(word)}`))
  ).json();
}

function wordButton(page: Page, word: string) {
  return page.getByRole('button', { name: `Look up ${word}` });
}

/**
 * Attach a named screenshot for the PR proof. The HTML report stores each
 * attachment under a content hash, so the manifest maps each name to its sha1.
 */
async function proof(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const body = await page.screenshot();
  const sha1 = createHash('sha1').update(body).digest('hex');
  await testInfo.attach(name, { body, contentType: 'image/png' });
  await testInfo.attach(`offline-proof-manifest ${name}`, {
    body: JSON.stringify({ marker: 'offline-proof-manifest', name, sha1 }),
    contentType: 'application/json',
  });
}

async function proofData(testInfo: TestInfo, name: string, data: unknown): Promise<void> {
  await testInfo.attach(`offline-proof-data ${name}`, {
    body: JSON.stringify({ marker: 'offline-proof-data', name, data }, null, 2),
    contentType: 'application/json',
  });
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

/** The saved HTML of `path`, or null when the page cache has no copy. */
async function savedHtml(page: Page, path: string): Promise<string | null> {
  return page.evaluate(async (target) => {
    for (const name of await caches.keys()) {
      if (!name.startsWith('lector-pages-')) continue;
      const hit = await (await caches.open(name)).match(target, { ignoreVary: true });
      if (hit) return hit.text();
    }
    return null;
  }, path);
}

async function waitForSavedPage(page: Page, path: string): Promise<string> {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, {
    timeout: 30_000,
  });
  await expect
    .poll(async () => (await savedHtml(page, path)) !== null, { timeout: 30_000 })
    .toBe(true);
  return (await savedHtml(page, path)) ?? '';
}

async function storageKeys(page: Page) {
  return page.evaluate(async () => {
    const cacheNames = await caches.keys();
    const pages: Record<string, string[]> = {};
    for (const name of cacheNames) {
      if (!name.startsWith('lector-pages-')) continue;
      pages[name] = (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname);
    }
    const idbKeys = await new Promise<string[]>((resolve) => {
      const open = indexedDB.open('lector-offline');
      open.onerror = () => resolve([]);
      open.onsuccess = () => {
        const db = open.result;
        const req = db.transaction('snapshots').objectStore('snapshots').getAllKeys();
        req.onsuccess = () => {
          db.close();
          resolve(req.result.map(String));
        };
        req.onerror = () => {
          db.close();
          resolve([]);
        };
      };
    });
    return { cacheNames, pages, snapshotKeys: idbKeys };
  });
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/;

async function markKnownOffline(page: Page, word: string) {
  await wordButton(page, word).click();
  const drawer = page.getByTestId('translation-drawer');
  await expect(drawer).toHaveClass(/translate-x-0/);
  await drawer.getByTestId('mark-word-known').click();
  await expect(wordButton(page, word)).toHaveAttribute('data-word-state', 'known');
  await expect(drawer).toHaveClass(/translate-x-full/);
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
  }, testInfo) => {
    test.skip(!externalServer, NO_WORKER);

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

    await waitForSavedPage(page, path);
    await expect.poll(() => hasSnapshot(page, 'lesson', lesson.lessonId)).toBe(true);
    await expect.poll(() => hasSnapshot(page, 'known-words', 'af')).toBe(true);
    await proof(page, testInfo, '1-lesson-online');

    await context.setOffline(true);
    await page.reload();

    await expect(page.getByTestId('offline-banner')).toHaveText('Offline: changes will sync');
    await expect(wordButton(page, known)).toHaveAttribute('data-word-state', 'known');
    await expect(wordButton(page, fresh)).toHaveAttribute('data-word-state', 'new');
    await proof(page, testInfo, '2-lesson-reloaded-offline');
    await proofData(testInfo, 'storage-keys', await storageKeys(page));
  });

  test('opens a saved lesson from a link click with no connection', async ({
    page,
    context,
    request,
  }, testInfo) => {
    test.skip(!externalServer, NO_WORKER);

    const word = uniqueWord('skakel');
    const title = `Offline Link ${word}`;
    const lesson = await createLesson(request, `Die ${word} werk sonder net.`, title);
    collectionId = lesson.collectionId;

    await page.goto('/');
    await page.getByText(title).first().click();
    await expect(page).toHaveURL(new RegExp(`/collection/${lesson.collectionId}$`));
    await page.getByRole('link', { name: /Aflyn/ }).first().click();
    await expect(page).toHaveURL(new RegExp(`/read/${lesson.lessonId}$`));
    await expect(wordButton(page, word)).toBeVisible();

    await waitForSavedPage(page, '/');
    await waitForSavedPage(page, `/collection/${lesson.collectionId}`);
    await waitForSavedPage(page, `/read/${lesson.lessonId}`);
    await expect.poll(() => hasSnapshot(page, 'lesson', lesson.lessonId)).toBe(true);
    await expect.poll(() => hasSnapshot(page, 'collection', lesson.collectionId)).toBe(true);

    await context.setOffline(true);
    // A full load of the library, so the client router has no cached route data.
    await page.goto('/');
    await expect(page.getByTestId('offline-banner')).toBeVisible();
    await page.getByText(title).first().click();
    await expect(page).toHaveURL(new RegExp(`/collection/${lesson.collectionId}$`));
    await page.getByRole('link', { name: /Aflyn/ }).first().click();
    await expect(page).toHaveURL(new RegExp(`/read/${lesson.lessonId}$`));
    await expect(wordButton(page, word)).toHaveAttribute('data-word-state', 'new');
    await expect(page.getByText('You are offline')).toHaveCount(0);
    await proof(page, testInfo, '5-link-click-offline');
  });

  test('keeps no lesson text or account data in the saved HTML', async ({ page, request }) => {
    test.skip(!externalServer, NO_WORKER);

    const word = uniqueWord('geheim');
    const title = `Private ${word}`;
    const lesson = await createLesson(request, `Die ${word} is privaat.`, title);
    collectionId = lesson.collectionId;

    await page.goto(`/read/${lesson.lessonId}`);
    await expect(wordButton(page, word)).toBeVisible();
    const lessonHtml = await waitForSavedPage(page, `/read/${lesson.lessonId}`);
    await page.goto('/');
    await expect(page.getByText(title).first()).toBeVisible();
    const libraryHtml = await waitForSavedPage(page, '/');

    for (const html of [lessonHtml, libraryHtml]) {
      expect(html.length).toBeGreaterThan(0);
      expect(html).not.toContain(word);
      expect(html).not.toContain(title);
      expect(html).not.toMatch(EMAIL);
    }
  });

  test('marks a word known with no connection and sends it when the connection returns', async ({
    page,
    context,
    request,
  }, testInfo) => {
    const word = uniqueWord('woord');
    const lesson = await createLesson(request, `Die ${word} staan hier.`);
    collectionId = lesson.collectionId;

    await page.goto(`/read/${lesson.lessonId}`);
    await expect(wordButton(page, word)).toHaveAttribute('data-word-state', 'new');

    await context.setOffline(true);
    await expect(page.getByTestId('offline-banner')).toHaveText('Offline: changes will sync');

    await markKnownOffline(page, word);
    await expect(page.getByText('Could not mark the word as known')).toHaveCount(0);
    expect((await serverWordStates(request))[word]).toBeUndefined();
    await proof(page, testInfo, '3-word-marked-known-offline');

    await context.setOffline(false);

    await expect
      .poll(async () => (await serverWordStates(request))[word], { timeout: 30_000 })
      .toBe('known');
    const rows = await serverVocabRows(request, word);
    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBe('known');
    await expect(page.getByTestId('offline-banner')).toHaveCount(0);
    await proof(page, testInfo, '4-after-reconnect');
    await proofData(testInfo, 'server-rows', {
      vocab: rows,
      knownWords: { [word]: (await serverWordStates(request))[word] },
    });
  });

  test('sends later offline changes to the server row that already had the word', async ({
    page,
    context,
    request,
  }) => {
    const word = uniqueWord('bestaan');
    const lesson = await createLesson(request, `Die ${word} is hier.`);
    collectionId = lesson.collectionId;

    await page.goto(`/read/${lesson.lessonId}`);
    await expect(wordButton(page, word)).toHaveAttribute('data-word-state', 'new');
    await context.setOffline(true);

    // Another device saves the word first. This device cannot see that row.
    const seeded = await request.post(apiUrl('/api/vocab'), {
      data: { text: word, state: 'level2', language: 'af', type: 'word' },
    });
    const { id: serverId } = await seeded.json();

    await markKnownOffline(page, word);
    await wordButton(page, word).click();
    await page.getByTestId('translation-drawer').getByTestId('ignore-word').click();
    await expect(wordButton(page, word)).toHaveAttribute('data-word-state', 'ignored');

    await context.setOffline(false);

    await expect
      .poll(async () => (await serverWordStates(request))[word], { timeout: 30_000 })
      .toBe('ignored');
    const rows = await serverVocabRows(request, word);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: serverId, state: 'ignored' });
    await expect(page.getByTestId('offline-rejected')).toHaveCount(0);
  });

  test('does not let an old offline change replace a newer change from another device', async ({
    page,
    context,
    request,
  }) => {
    const word = uniqueWord('nuwer');
    const lesson = await createLesson(request, `Die ${word} is hier.`);
    collectionId = lesson.collectionId;

    await page.goto(`/read/${lesson.lessonId}`);
    await expect(wordButton(page, word)).toHaveAttribute('data-word-state', 'new');
    await context.setOffline(true);
    await markKnownOffline(page, word);

    // Another device changes the word after this device did.
    await request.post(apiUrl('/api/vocab'), {
      data: { text: word, state: 'level3', language: 'af', type: 'word' },
    });

    await context.setOffline(false);
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              new Promise<number>((resolve) => {
                const open = indexedDB.open('lector-offline');
                open.onsuccess = () => {
                  const db = open.result;
                  const req = db.transaction('queue').objectStore('queue').count();
                  req.onsuccess = () => {
                    db.close();
                    resolve(req.result);
                  };
                };
              }),
          ),
        { timeout: 30_000 },
      )
      .toBe(0);

    const rows = await serverVocabRows(request, word);
    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBe('level3');
    expect((await serverWordStates(request))[word]).toBe('level3');
  });

  test('shows a change that the server refused until the learner dismisses it', async ({
    page,
    context,
    request,
  }, testInfo) => {
    const word = uniqueWord('geweier');
    const lesson = await createLesson(request, `Die ${word} is hier.`);
    collectionId = lesson.collectionId;

    await page.goto(`/read/${lesson.lessonId}`);
    await expect(wordButton(page, word)).toHaveAttribute('data-word-state', 'new');
    await context.setOffline(true);
    await markKnownOffline(page, word);

    // The lesson goes away on the server, so the saved word names a lesson that is gone.
    await request.delete(apiUrl(`/api/collections/${lesson.collectionId}`));
    collectionId = undefined;

    await context.setOffline(false);
    const rejected = page.getByTestId('offline-rejected');
    await expect(rejected).toContainText('The server did not accept 1 word change', {
      timeout: 30_000,
    });
    await expect(rejected).toContainText(word);
    await proof(page, testInfo, '6-rejected-change');

    await rejected.getByRole('button', { name: 'Dismiss' }).click();
    await expect(rejected).toHaveCount(0);
  });
});
