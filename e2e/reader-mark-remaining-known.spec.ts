import { test, expect, Page, TestInfo } from '@playwright/test';
import { apiUrl } from './api';

// Mark remaining as known (#495). The words are unique to this spec, so other
// specs cannot give them a state.
const TITLE = 'E2E Mark Remaining';
const TEXT =
  'Vlermuis mierkat rivierbank. Vlermuis stilweg kwaggapad sterretjie bobbejaanspinnekop.\n\n' +
  'Lees [meer](https://example.com/spookwoord).';
const WORDS = [
  'vlermuis',
  'mierkat',
  'rivierbank',
  'stilweg',
  'kwaggapad',
  'sterretjie',
  'bobbejaanspinnekop',
  'lees',
  'meer',
];
const SEGMENTS = [
  { idx: 0, startMs: 0, endMs: 2000, text: 'Vlermuis mierkat rivierbank.' },
  {
    idx: 1,
    startMs: 2000,
    endMs: 4000,
    text: 'Vlermuis stilweg kwaggapad sterretjie bobbejaanspinnekop.',
  },
];

/** 16-bit mono PCM WAV of silence, so the listen-along audio element loads. */
function silentWav(seconds: number): Buffer {
  const sampleRate = 8000;
  const dataSize = Math.round(sampleRate * seconds) * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

async function setStates(page: Page, updates: Array<{ word: string; state: string }>) {
  const res = await page.request.post(apiUrl('/api/known-words'), {
    data: { language: 'af', updates },
  });
  expect(res.ok()).toBeTruthy();
}

async function knownWords(page: Page): Promise<Record<string, string>> {
  const res = await page.request.get(apiUrl('/api/known-words?language=af'));
  return res.json();
}

async function wordsMarkedKnownToday(page: Page): Promise<number> {
  const res = await page.request.get(apiUrl('/api/stats/today?language=af'));
  return (await res.json()).wordsMarkedKnown ?? 0;
}

/** Every test word new, then `mierkat` level1, `sterretjie` known, `kwaggapad` ignored. */
async function resetStates(page: Page) {
  await setStates(page, [
    ...WORDS.map((word) => ({ word, state: 'new' })),
    { word: 'spookwoord', state: 'new' },
    { word: 'mierkat', state: 'level1' },
    { word: 'kwaggapad', state: 'ignored' },
    { word: 'sterretjie', state: 'known' },
  ]);
}

async function createLesson(page: Page): Promise<string> {
  const res = await page.request.get(apiUrl('/api/collections'));
  for (const c of await res.json()) {
    if (c.title === TITLE) await page.request.delete(apiUrl(`/api/collections/${c.id}`));
  }
  const col = await page.request.post(apiUrl('/api/collections'), {
    data: { title: TITLE, language: 'af' },
  });
  const { id: collectionId } = await col.json();
  await page.request.post(apiUrl(`/api/collections/${collectionId}/lessons`), {
    data: { title: 'Diere', textContent: TEXT },
  });
  const lessons = await (
    await page.request.get(apiUrl(`/api/collections/${collectionId}/lessons`))
  ).json();
  return lessons[0].id;
}

function word(page: Page, text: string) {
  return page.getByTestId('reader-word').filter({ hasText: new RegExp(`^${text}$`) });
}

/** Named screenshot for the PR proof. CI keeps it in the HTML report. */
async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  });
}

/** The test-word rows of `knownWords`, for the PR proof. */
async function attachRows(page: Page, testInfo: TestInfo, name: string) {
  const all = await knownWords(page);
  const rows = Object.fromEntries(WORDS.map((w) => [w, all[w] ?? '(no row)']));
  await testInfo.attach(name, {
    body: JSON.stringify(rows, null, 2),
    contentType: 'application/json',
  });
}

function postKnownWords(page: Page) {
  return page.waitForResponse(
    (r) => r.url().includes('/api/known-words') && r.request().method() === 'POST',
  );
}

test.describe('Mark remaining as known (#495)', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await resetStates(page);
  });

  test('reader: cancel, confirm, undo, and a disabled control when no new word remains', async ({
    page,
  }, testInfo) => {
    const lessonId = await createLesson(page);
    const statBefore = await wordsMarkedKnownToday(page);

    await page.goto(`/read/${lessonId}`);
    await expect(word(page, 'Vlermuis').first()).toHaveAttribute('data-word-state', 'new', {
      timeout: 10000,
    });
    await attachRows(page, testInfo, 'reader-rows-before');
    await shot(page, testInfo, 'reader-1-before');

    // Unique new words: vlermuis, rivierbank, stilweg, bobbejaanspinnekop,
    // lees, meer. The link target is not a word in the reader.
    await page.getByTestId('mark-remaining-known').click();
    await expect(page.getByTestId('mark-remaining-known-count')).toHaveText('6 new words');
    await shot(page, testInfo, 'reader-2-dialog');
    await page.getByTestId('mark-remaining-known-cancel').click();
    await expect(page.getByTestId('mark-remaining-known-dialog')).toBeHidden();
    await expect(word(page, 'rivierbank')).toHaveAttribute('data-word-state', 'new');
    expect((await knownWords(page)).rivierbank).toBe('new');

    await page.getByTestId('mark-remaining-known').click();
    let saved = postKnownWords(page);
    await page.getByTestId('mark-remaining-known-confirm').click();
    expect((await saved).ok()).toBeTruthy();

    await expect(word(page, 'rivierbank')).toHaveAttribute('data-word-state', 'known');
    await expect(word(page, 'Vlermuis').first()).toHaveAttribute('data-word-state', 'known');
    await expect(word(page, 'mierkat')).toHaveAttribute('data-word-state', 'level1');
    await expect(word(page, 'sterretjie')).toHaveAttribute('data-word-state', 'known');
    await expect(word(page, 'kwaggapad')).toHaveAttribute('data-word-state', 'ignored');
    await expect(page.getByText('Lector marked 6 new words as known.')).toBeVisible();
    await expect(page.getByTestId('mark-remaining-known-dialog')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    await shot(page, testInfo, 'reader-3-after');

    const states = await knownWords(page);
    expect(states.vlermuis).toBe('known');
    expect(states.meer).toBe('known');
    expect(states.mierkat).toBe('level1');
    expect(states.sterretjie).toBe('known');
    expect(states.kwaggapad).toBe('ignored');
    expect(states.spookwoord).toBe('new');
    await attachRows(page, testInfo, 'reader-rows-after');

    // No vocab rows: these words have no translation.
    const vocab = await (await page.request.get(apiUrl('/api/vocab?text=rivierbank'))).json();
    expect(vocab).toEqual([]);

    // Undo sets the written words back to new and leaves the others alone.
    saved = postKnownWords(page);
    await page.getByRole('button', { name: 'Undo' }).click();
    expect((await saved).ok()).toBeTruthy();
    await expect(word(page, 'rivierbank')).toHaveAttribute('data-word-state', 'new');
    await expect(word(page, 'mierkat')).toHaveAttribute('data-word-state', 'level1');
    await expect(word(page, 'sterretjie')).toHaveAttribute('data-word-state', 'known');
    await expect(page.getByTestId('mark-remaining-known')).toBeEnabled();
    await shot(page, testInfo, 'reader-4-undo');
    const undone = await knownWords(page);
    expect(undone.rivierbank).toBe('new');
    expect(undone.mierkat).toBe('level1');
    expect(undone.sterretjie).toBe('known');
    expect(undone.kwaggapad).toBe('ignored');
    await attachRows(page, testInfo, 'reader-rows-after-undo');
    // An undo adds nothing to the daily stat.
    expect(await wordsMarkedKnownToday(page)).toBe(statBefore);

    // Undo closes its toast. sonner keeps a closed toast in the DOM for its exit
    // phase, so wait until it is gone before a second toast with the same text.
    await expect(page.getByText('Lector marked 6 new words as known.')).toHaveCount(0);

    // Confirm again and let the toast close. The stat counts the words then.
    await page.getByTestId('mark-remaining-known').click();
    saved = postKnownWords(page);
    await page.getByTestId('mark-remaining-known-confirm').click();
    expect((await saved).ok()).toBeTruthy();
    await expect(page.getByText('Lector marked 6 new words as known.')).toBeHidden({
      timeout: 15000,
    });
    await expect.poll(() => wordsMarkedKnownToday(page)).toBe(statBefore + 6);

    // Open the lesson again. No new word remains, so the control is disabled.
    await page.reload();
    await expect(word(page, 'stilweg')).toHaveAttribute('data-word-state', 'known', {
      timeout: 10000,
    });
    await expect(page.getByTestId('mark-remaining-known')).toBeDisabled();
  });

  test('the control is disabled during the save, and a failed save restores the colours', async ({
    page,
  }) => {
    const lessonId = await createLesson(page);
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/known-words', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      await held;
      await route.fulfill({ status: 500, json: { error: 'boom' } });
    });

    await page.goto(`/read/${lessonId}`);
    await expect(word(page, 'stilweg')).toHaveAttribute('data-word-state', 'new', {
      timeout: 10000,
    });
    await page.getByTestId('mark-remaining-known').click();
    await page.getByTestId('mark-remaining-known-confirm').click();

    await expect(page.getByTestId('mark-remaining-known')).toBeDisabled();
    await expect(word(page, 'stilweg')).toHaveAttribute('data-word-state', 'known');
    release();

    await expect(page.getByText('Lector cannot save the known words')).toBeVisible();
    await expect(word(page, 'stilweg')).toHaveAttribute('data-word-state', 'new');
    await expect(word(page, 'mierkat')).toHaveAttribute('data-word-state', 'level1');
    await expect(page.getByTestId('mark-remaining-known')).toBeEnabled();
    expect((await knownWords(page)).stilweg).toBe('new');
  });

  test('listen-along: confirm and undo', async ({ page }, testInfo) => {
    const lessonId = await createLesson(page);
    await page.route(`**/api/lessons/${lessonId}`, async (route) => {
      const response = await route.fetch();
      const lesson = await response.json();
      await route.fulfill({
        response,
        json: {
          ...lesson,
          textContent: SEGMENTS.map((s) => s.text).join(' '),
          transcriptionStatus: 'done',
          transcriptionError: null,
          audioDurationMs: 4000,
        },
      });
    });
    await page.route(`**/api/lessons/${lessonId}/segments`, (route) =>
      route.fulfill({ json: SEGMENTS }),
    );
    await page.route(`**/api/lessons/${lessonId}/audio`, (route) =>
      route.fulfill({ status: 200, contentType: 'audio/wav', body: silentWav(4.5) }),
    );

    await page.goto(`/read/${lessonId}`);
    await page.getByTestId('listen-along-toggle').click({ timeout: 10000 });
    const listen = page.getByTestId('listen-along');
    await expect(listen).toBeVisible();
    const listenWord = (text: string) =>
      listen.getByTestId('reader-word').filter({ hasText: new RegExp(`^${text}$`) });
    await expect(listenWord('stilweg')).toHaveAttribute('data-word-state', 'new');
    await shot(page, testInfo, 'listen-1-before');

    await listen.getByTestId('mark-remaining-known').click();
    await expect(page.getByTestId('mark-remaining-known-count')).toHaveText('4 new words');
    await shot(page, testInfo, 'listen-2-dialog');
    let saved = postKnownWords(page);
    await page.getByTestId('mark-remaining-known-confirm').click();
    expect((await saved).ok()).toBeTruthy();

    await expect(listenWord('stilweg')).toHaveAttribute('data-word-state', 'known');
    await expect(listenWord('mierkat')).toHaveAttribute('data-word-state', 'level1');
    await expect(listenWord('sterretjie')).toHaveAttribute('data-word-state', 'known');
    await expect(listenWord('kwaggapad')).toHaveAttribute('data-word-state', 'ignored');
    await expect(listen.getByTestId('mark-remaining-known')).toBeDisabled();
    expect((await knownWords(page)).bobbejaanspinnekop).toBe('known');
    await expect(page.getByTestId('mark-remaining-known-dialog')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    await shot(page, testInfo, 'listen-3-after');

    saved = postKnownWords(page);
    await page.getByRole('button', { name: 'Undo' }).click();
    expect((await saved).ok()).toBeTruthy();
    await expect(listenWord('stilweg')).toHaveAttribute('data-word-state', 'new');
    await expect(listenWord('mierkat')).toHaveAttribute('data-word-state', 'level1');
    await expect(listenWord('kwaggapad')).toHaveAttribute('data-word-state', 'ignored');
    await expect(listen.getByTestId('mark-remaining-known')).toBeEnabled();
    await shot(page, testInfo, 'listen-4-undo');
    expect((await knownWords(page)).bobbejaanspinnekop).toBe('new');
  });
});
