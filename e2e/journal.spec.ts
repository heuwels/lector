import { test, expect } from '@playwright/test';
import { apiUrl } from './api';

const TEST_PREFIX = '2099'; // Far future dates to avoid conflicts

/** Today in this machine's zone — the zone the API falls back to for day windows. */
function localToday(): string {
  const d = new Date();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

test.describe('Journal', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    // Clean up any test entries
    const res = await page.request.get(apiUrl('/api/journal?limit=100'));
    const entries = await res.json();
    for (const e of entries) {
      if (e.entryDate.startsWith(TEST_PREFIX)) {
        await page.request.delete(apiUrl(`/api/journal/${e.id}`));
      }
    }
  });

  test('should navigate to journal page', async ({ page }) => {
    await page.goto('/journal');
    await page.waitForLoadState('load');
    await expect(page.getByRole('heading', { level: 1, name: 'Journal' })).toBeVisible();
  });

  test('keeps an empty journal page free of scrollbars when the window shrinks', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 950 });
    await page.goto('/journal');
    const editor = page.getByPlaceholder(/journal entry in/i);
    await expect(editor).toBeVisible();
    const sheet = page.locator('.journal-lines').locator('..');
    const initialHeight = await editor.evaluate((el) => el.clientHeight);

    await page.setViewportSize({ width: 1280, height: 740 });
    await expect.poll(() => editor.evaluate((el) => el.clientHeight)).toBeLessThan(initialHeight);
    expect(await sheet.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
  });

  test('fits a long draft to the editor width when the sidebar collapses and expands', async ({
    page,
  }) => {
    // Keep the draft out of the database.
    await page.route('**/api/journal**', (route) =>
      route.request().method() === 'GET' ? route.fallback() : route.abort(),
    );
    await page.setViewportSize({ width: 1100, height: 730 });
    await page.goto('/journal');
    const editor = page.getByPlaceholder(/journal entry in/i);
    await expect(editor).toBeVisible();
    await editor.fill('Die hond loop elke oggend saam met my in die park. '.repeat(200));
    const overflow = () => editor.evaluate((el) => el.scrollHeight - el.clientHeight);
    await expect.poll(overflow).toBe(0);
    const narrowHeight = await editor.evaluate((el) => el.clientHeight);

    const sidebar = page.locator('aside');
    // A wider editor needs fewer lines, so the editor gets shorter.
    await sidebar.getByTestId('sidebar-collapse').click();
    await expect.poll(() => editor.evaluate((el) => el.clientHeight)).toBeLessThan(narrowHeight);
    // A narrower editor needs more lines. No text may go below the editor.
    await sidebar.getByTestId('sidebar-collapse').click();
    await expect.poll(() => editor.evaluate((el) => el.clientHeight)).toBe(narrowHeight);
    expect(await overflow()).toBe(0);
  });

  test('should show journal in navigation', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('load');
    await expect(page.getByRole('link', { name: 'Journal' })).toBeVisible();
  });

  test('should show New Entry button', async ({ page }) => {
    await page.goto('/journal');
    await page.waitForLoadState('load');
    await expect(page.getByRole('button', { name: 'New Entry' })).toBeVisible();
  });

  test('should create and save a draft entry via API', async ({ page }) => {
    const createRes = await page.request.post(apiUrl('/api/journal'), {
      data: { body: "Dit is 'n toets inskrywing.", entryDate: '2099-01-01' },
    });
    expect(createRes.ok()).toBeTruthy();
    const { id, entryDate } = await createRes.json();
    expect(entryDate).toBe('2099-01-01');

    const getRes = await page.request.get(apiUrl(`/api/journal/${id}`));
    const entry = await getRes.json();
    expect(entry.body).toBe("Dit is 'n toets inskrywing.");
    expect(entry.status).toBe('draft');
    expect(entry.wordCount).toBe(5);
    expect(entry.corrections).toBeNull();

    await page.request.delete(apiUrl(`/api/journal/${id}`));
  });

  test('should allow multiple entries per day', async ({ page }) => {
    const res1 = await page.request.post(apiUrl('/api/journal'), {
      data: { body: 'Eerste inskrywing.', entryDate: '2099-01-01' },
    });
    const res2 = await page.request.post(apiUrl('/api/journal'), {
      data: { body: 'Tweede inskrywing.', entryDate: '2099-01-01' },
    });
    expect(res1.ok()).toBeTruthy();
    expect(res2.ok()).toBeTruthy();

    const { id: id1 } = await res1.json();
    const { id: id2 } = await res2.json();
    expect(id1).not.toBe(id2);

    const listRes = await page.request.get(apiUrl('/api/journal?date=2099-01-01'));
    const entries = await listRes.json();
    expect(entries.length).toBe(2);

    await page.request.delete(apiUrl(`/api/journal/${id1}`));
    await page.request.delete(apiUrl(`/api/journal/${id2}`));
  });

  test('should delete an entry', async ({ page }) => {
    const createRes = await page.request.post(apiUrl('/api/journal'), {
      data: { body: 'Gaan verwyder word.', entryDate: '2099-01-01' },
    });
    const { id } = await createRes.json();

    const deleteRes = await page.request.delete(apiUrl(`/api/journal/${id}`));
    expect(deleteRes.ok()).toBeTruthy();

    const getRes = await page.request.get(apiUrl(`/api/journal/${id}`));
    expect(getRes.status()).toBe(404);
  });

  test('should open editor on New Entry click', async ({ page }) => {
    await page.goto('/journal');
    await page.waitForLoadState('load');

    await page.getByRole('button', { name: 'New Entry' }).click();

    await expect(page.getByPlaceholder(/journal entry in/i)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Finish page' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Finish & get correction' })).toBeVisible();
  });

  test('should save draft via UI and show in history', async ({ page }) => {
    await page.goto('/journal');
    await page.waitForLoadState('load');

    await page.getByRole('button', { name: 'New Entry' }).click();

    // No save button for drafts: the page autosaves three seconds after typing stops.
    const textarea = page.getByPlaceholder(/journal entry in/i);
    await textarea.fill('Ek het vandag geoefen.');

    await expect(page.getByText('Draft saved')).toBeVisible({ timeout: 8000 });
    await expect(page.getByText('Draft').first()).toBeVisible();

    // Clean up
    const today = new Date().toISOString().split('T')[0];
    const res = await page.request.get(apiUrl(`/api/journal?date=${today}`));
    const entries = await res.json();
    for (const e of entries) {
      if (e.body === 'Ek het vandag geoefen.') {
        await page.request.delete(apiUrl(`/api/journal/${e.id}`));
      }
    }
  });

  test('should show draft entries with Draft badge in history', async ({ page }) => {
    const createRes = await page.request.post(apiUrl('/api/journal'), {
      data: {
        body: 'Gister ek het na die stoor gaan.',
        entryDate: '2099-02-01',
      },
    });
    const { id } = await createRes.json();

    await page.goto('/journal');
    await page.waitForLoadState('load');

    await expect(page.getByText('Draft').first()).toBeVisible();

    await expect(page.getByText('Gister ek het na die stoor gaan.').first()).toBeVisible();

    await page.getByText('Gister ek het na die stoor gaan.').first().click();
    await expect(page.getByPlaceholder(/journal entry in/i)).toBeVisible();

    await page.request.delete(apiUrl(`/api/journal/${id}`));
  });

  test('saves without a correction call', async ({ page }) => {
    let correctCalls = 0;
    await page.route('**/api/journal/*/correct', async (route) => {
      correctCalls += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ correctedBody: 'x', corrections: [] }),
      });
    });

    await page.goto('/journal');
    await page.waitForLoadState('load');
    await page.getByRole('button', { name: 'New Entry' }).click();
    await page.getByPlaceholder(/journal entry in/i).fill("Vandag was 'n stil dag.");
    await page.getByRole('button', { name: 'Finish page' }).click();

    await expect(page.getByText('Get AI correction')).toBeVisible({
      timeout: 5000,
    });
    await expect(page.getByText('Perfect')).toHaveCount(0);
    expect(correctCalls).toBe(0);

    const today = new Date().toISOString().split('T')[0];
    const res = await page.request.get(apiUrl(`/api/journal?date=${today}`));
    const entries = await res.json();
    for (const e of entries) {
      if (e.body === "Vandag was 'n stil dag.") {
        expect(e.status).toBe('submitted');
        expect(e.corrections).toBeNull();
        await page.request.delete(apiUrl(`/api/journal/${e.id}`));
      }
    }
  });

  test('word counts cover saved entries only, on the stats page', async ({ page }) => {
    const before = await page.request.get(apiUrl('/api/journal?limit=200'));
    for (const e of await before.json()) {
      await page.request.delete(apiUrl(`/api/journal/${e.id}`));
    }

    // The month window is a calendar month in the API's zone, not UTC.
    const created = await page.request.post(apiUrl('/api/journal'), {
      data: { body: 'Een twee drie vier vyf', entryDate: localToday() },
    });
    const { id } = await created.json();
    const saved = await page.request.put(apiUrl(`/api/journal/${id}`), {
      data: { body: 'Een twee drie vier vyf', status: 'submitted' },
    });
    expect(saved.ok()).toBeTruthy();

    // A draft stays out of every total until the learner saves it.
    await page.request.post(apiUrl('/api/journal'), {
      data: { body: 'Nog drie woorde', entryDate: localToday() },
    });

    await page.goto('/stats');
    await page.waitForLoadState('load');
    const journalStats = page.getByTestId('journal-word-stats');
    await expect(journalStats).toBeVisible({ timeout: 20000 });
    await expect(journalStats.getByText('Journal words this month')).toBeVisible();
    await expect(journalStats.getByText('5').first()).toBeVisible();

    const after = await page.request.get(apiUrl('/api/journal?limit=200'));
    for (const e of await after.json()) {
      await page.request.delete(apiUrl(`/api/journal/${e.id}`));
    }
  });

  test('full journey: create, save draft, save, correct from the view', async ({ page }) => {
    const today = new Date().toISOString().split('T')[0];

    const existing = await page.request.get(apiUrl(`/api/journal?date=${today}`));
    const existingEntries = await existing.json();
    for (const e of existingEntries) {
      await page.request.delete(apiUrl(`/api/journal/${e.id}`));
    }

    let correctCalls = 0;
    await page.route('**/api/journal/*/correct', async (route) => {
      correctCalls += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          correctedBody: 'Gister het ek na die winkel gegaan. Ek het baie dinge gekoop.',
          corrections: [
            {
              original: 'Gister ek het',
              corrected: 'Gister het ek',
              explanation: 'V2 word order',
              type: 'word_order',
            },
            {
              original: 'stoor',
              corrected: 'winkel',
              explanation: 'Word choice',
              type: 'word_choice',
            },
          ],
          critique: {
            strengths: ['You told a full story.'],
            weaknesses: ['Word order is still unstable.'],
          },
        }),
      });
    });

    // The mocked /correct never reaches the DB, so the server still reads
    // corrections as null and the real PUT refuses a revision. Capture the
    // save here. journal.test.ts covers the stored revision.
    const revisionSaves: { revision?: string }[] = [];
    await page.route('**/api/journal/*', async (route) => {
      const request = route.request();
      if (request.method() === 'PUT') {
        const data = request.postDataJSON() as { revision?: string } | null;
        if (data && typeof data.revision === 'string') {
          revisionSaves.push(data);
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ success: true }),
          });
          return;
        }
      }
      await route.fallback();
    });

    await page.goto('/journal');
    await page.waitForLoadState('load');
    await page.getByRole('button', { name: 'New Entry' }).click();

    await page
      .getByPlaceholder(/journal entry in/i)
      .fill('Gister ek het na die stoor gaan. Ek het koop baie dinge.');

    // With no title, the header and the timeline show the first line of the text.
    await expect(page.getByTestId('journal-title-input')).toHaveAttribute(
      'placeholder',
      'Gister ek het na die stoor gaan. Ek het koop baie dinge.',
    );

    // Autosave creates the draft and puts it on the timeline.
    await expect(page.getByText('Draft saved')).toBeVisible({ timeout: 8000 });
    const timeline = page.getByTestId('journal-timeline');
    await expect(timeline.getByText('Gister ek het na die stoor gaan.')).toBeVisible();

    // A title replaces the first-line fallback everywhere.
    await page.getByTestId('journal-title-input').fill('Die winkel');
    await expect(timeline.getByText('Die winkel')).toBeVisible({ timeout: 8000 });

    await page.goto('/vocab');
    await page.waitForLoadState('load');

    await page.goto('/journal');
    await page.waitForLoadState('load');
    await expect(timeline.getByText('Die winkel')).toBeVisible();

    await timeline.getByText('Die winkel').click();
    await expect(page.getByPlaceholder(/journal entry in/i)).toHaveValue(
      'Gister ek het na die stoor gaan. Ek het koop baie dinge.',
    );
    await expect(page.getByTestId('journal-title-input')).toHaveValue('Die winkel');

    await page.getByRole('button', { name: 'Finish page' }).click();
    await expect(page.getByTestId('journal-title')).toHaveText('Die winkel');
    await expect(page.getByRole('button', { name: 'Get AI correction' })).toBeVisible({
      timeout: 5000,
    });

    await page.getByRole('button', { name: 'Get AI correction' }).click();
    await expect(page.getByRole('button', { name: 'Corrections', exact: true })).toBeVisible({
      timeout: 5000,
    });
    await page.getByRole('button', { name: 'Corrections', exact: true }).click();
    await expect(page.getByText('2 corrections:')).toBeVisible();

    await page.getByRole('button', { name: 'Critique', exact: true }).click();
    await expect(page.getByText('You told a full story.')).toBeVisible();
    await expect(page.getByText('Word order is still unstable.')).toBeVisible();

    await page.getByRole('button', { name: 'Revision', exact: true }).click();
    await expect(page.getByPlaceholder(/Write the page again/i)).toBeVisible();

    // All three texts on one face: the original, the correction, the revision.
    await expect(page.getByText('Your text')).toBeVisible();
    await expect(page.getByText('Corrected', { exact: true })).toBeVisible();
    await expect(
      page.getByText('Gister het ek na die winkel gegaan. Ek het baie dinge gekoop.'),
    ).toBeVisible();

    await page
      .getByPlaceholder(/Write the page again/i)
      .fill('Gister het ek na die winkel gegaan. Ek het baie dinge gekoop.');
    await page.getByRole('button', { name: 'Save revision' }).click();
    await expect.poll(() => revisionSaves.length, { timeout: 5000 }).toBe(1);
    expect(revisionSaves[0].revision).toBe(
      'Gister het ek na die winkel gegaan. Ek het baie dinge gekoop.',
    );

    // The revision is text the learner writes. It never runs the model again.
    expect(correctCalls).toBe(1);

    const apiRes = await page.request.get(apiUrl(`/api/journal?date=${today}`));
    const entries = await apiRes.json();
    for (const e of entries) {
      if (e.body.startsWith('Gister ek het na die stoor gaan.')) {
        await page.request.delete(apiUrl(`/api/journal/${e.id}`));
      }
    }
  });

  // ---- Data safety (#616): autosave races, device copy, auth failures, two tabs ----

  test.describe('data safety', () => {
    test.setTimeout(90_000);

    type Entry = { id: string; body: string; title: string | null; status: string };

    const editor = (page: import('@playwright/test').Page) =>
      page.getByPlaceholder(/journal entry in/i);

    /** Attach a screenshot to the HTML report as proof of the state. */
    async function proof(page: import('@playwright/test').Page, name: string) {
      await test.info().attach(name, { body: await page.screenshot(), contentType: 'image/png' });
    }

    async function entriesWith(page: import('@playwright/test').Page, marker: string) {
      const res = await page.request.get(apiUrl('/api/journal?limit=200'));
      const all = (await res.json()) as Entry[];
      return all.filter((e) => e.body.includes(marker));
    }

    async function cleanUp(page: import('@playwright/test').Page, marker: string) {
      for (const e of await entriesWith(page, marker)) {
        await page.request.delete(apiUrl(`/api/journal/${e.id}`));
      }
    }

    const isCreate = (method: string, url: string) =>
      method === 'POST' && new URL(url).pathname === '/api/journal';
    const isUpdate = (method: string, url: string) =>
      method === 'PUT' && /^\/api\/journal\/[^/]+$/.test(new URL(url).pathname);
    const isList = (method: string, url: string) =>
      method === 'GET' && new URL(url).pathname === '/api/journal';

    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    // Every journal API call. The handlers pick the method and path they change.
    const journalApi = (url: URL) => url.pathname.startsWith('/api/journal');

    test('typing during the first create makes one entry with the full text', async ({ page }) => {
      const marker = `race-${Date.now()}`;
      // Hold every create for 3 seconds, as a slow phone link does.
      await page.route(journalApi, async (route) => {
        const req = route.request();
        if (isCreate(req.method(), req.url())) await sleep(3000);
        await route.fallback();
      });

      await page.goto('/journal');
      await page.waitForLoadState('load');
      await page.getByRole('button', { name: 'New Entry' }).click();

      const created = page.waitForRequest((r) => isCreate(r.method(), r.url()));
      await editor(page).fill(`Hallo ${marker}`);
      await created; // the autosave create is now in flight
      await editor(page).fill(`Hallo ${marker} wêreld`); // typed inside the delay

      await expect(page.getByText('Draft saved')).toBeVisible({ timeout: 20_000 });
      await expect
        .poll(async () => (await entriesWith(page, marker)).map((e) => e.body), {
          timeout: 10_000,
        })
        .toEqual([`Hallo ${marker} wêreld`]);
      await proof(page, 'race: one entry with the full text');
      await cleanUp(page, marker);
    });

    test('a click on the open draft keeps the text typed since the last save', async ({ page }) => {
      const marker = `click-${Date.now()}`;
      const created = await page.request.post(apiUrl('/api/journal'), {
        data: { body: `Eerste reël ${marker}\nbasis` },
      });
      expect(created.ok()).toBeTruthy();

      await page.goto('/journal');
      await page.waitForLoadState('load');
      const timeline = page.getByTestId('journal-timeline');
      await timeline.getByText(`Eerste reël ${marker}`).click();
      await expect(editor(page)).toHaveValue(`Eerste reël ${marker}\nbasis`);

      const newer = `Eerste reël ${marker}\nbasis en nuwe woorde`;
      await editor(page).fill(newer);
      // Within the 3-second autosave delay: click the same page on the timeline.
      await timeline.getByText(`Eerste reël ${marker}`).click();
      await expect(editor(page)).toHaveValue(newer);
      await proof(page, 'click on the open draft: newer text kept');

      await expect(page.getByText('Draft saved')).toBeVisible({ timeout: 15_000 });
      await expect
        .poll(async () => (await entriesWith(page, marker)).map((e) => e.body))
        .toEqual([newer]);
      await cleanUp(page, marker);
    });

    test('text typed before the list loads stays, and the older draft is not touched', async ({
      page,
    }) => {
      const marker = `early-${Date.now()}`;
      const older = `Ouer konsep ${marker}`;
      await page.request.post(apiUrl('/api/journal'), { data: { body: older } });
      // Hold every list load until the learner has typed. (In development React
      // mounts the page twice, so there are two loads.)
      let release: () => void = () => {};
      const typed = new Promise<void>((resolve) => (release = resolve));
      await page.route(journalApi, async (route) => {
        const req = route.request();
        if (isList(req.method(), req.url())) await typed;
        await route.fallback();
      });

      await page.goto('/journal');
      const early = `Vroeg getik ${marker}`;
      await editor(page).fill(early);
      release();
      // The list arrives: the timeline shows the older draft, the editor keeps the new text.
      await expect(page.getByTestId('journal-timeline').getByText(older)).toBeVisible({
        timeout: 15_000,
      });
      await expect(editor(page)).toHaveValue(early);
      await proof(page, 'typed before the list loaded: text kept');

      await expect(page.getByText('Draft saved')).toBeVisible({ timeout: 15_000 });
      await expect
        .poll(async () => (await entriesWith(page, marker)).map((e) => e.body).sort())
        .toEqual([older, early].sort());
      await cleanUp(page, marker);
    });

    test('a reload within 3 seconds of typing keeps the text, as one entry', async ({ page }) => {
      const marker = `reload-${Date.now()}`;
      await page.goto('/journal');
      await page.waitForLoadState('load');
      await page.getByRole('button', { name: 'New Entry' }).click();
      const text = `Herlaai toets ${marker}`;
      await editor(page).fill(text);
      // Before the 3-second autosave. The device copy (or the keepalive save) carries it.
      await page.reload();
      await page.waitForLoadState('load');

      await expect(editor(page)).toHaveValue(text, { timeout: 15_000 });
      await expect
        .poll(async () => (await entriesWith(page, marker)).map((e) => e.body), {
          timeout: 15_000,
        })
        .toEqual([text]);
      await cleanUp(page, marker);
    });

    test('a device copy the server never got comes back with a notice and saves once', async ({
      page,
    }) => {
      const marker = `copy-${Date.now()}`;
      const id = `e2e-${Date.now()}`;
      const text = `Op die toestel ${marker}`;
      // The copy a closed tab leaves behind: a new page whose create never landed.
      await page.addInitScript(
        ([key, value]) => {
          // Seed once per tab: the reload below must see what the page left.
          if (window.sessionStorage.getItem('e2e-seeded')) return;
          window.sessionStorage.setItem('e2e-seeded', '1');
          window.localStorage.setItem(key, value);
        },
        [
          `lector-journal-draft:local:${id}`,
          JSON.stringify({
            page: id,
            entryId: null,
            language: 'af',
            text,
            title: '',
            baseUpdatedAt: null,
            savedAt: Date.now(),
          }),
        ],
      );

      await page.goto('/journal');
      await page.waitForLoadState('load');
      await expect(page.getByTestId('journal-restored-notice')).toBeVisible({ timeout: 15_000 });
      await expect(editor(page)).toHaveValue(text);
      await expect(page.getByText('Draft saved')).toBeVisible({ timeout: 15_000 });
      await proof(page, 'device copy restored with a notice');
      const saved = await entriesWith(page, marker);
      expect(saved.map((e) => [e.id, e.body])).toEqual([[id, text]]);

      // The server has it now, so the copy is gone: a second visit shows no notice.
      await page.reload();
      await page.waitForLoadState('load');
      await expect(page.getByTestId('journal-timeline').getByText(text)).toBeVisible();
      await expect(page.getByTestId('journal-restored-notice')).toHaveCount(0);
      await cleanUp(page, marker);
    });

    for (const status of [401, 402]) {
      test(`a ${status} on autosave keeps the text and says why`, async ({ page }) => {
        const marker = `auth${status}-${Date.now()}`;
        let refuse = true;
        await page.route(journalApi, async (route) => {
          const req = route.request();
          if (refuse && (isCreate(req.method(), req.url()) || isUpdate(req.method(), req.url()))) {
            await route.fulfill({
              status,
              contentType: 'application/json',
              body: JSON.stringify({
                error: status === 401 ? 'Unauthorized' : 'subscription_required',
              }),
            });
            return;
          }
          await route.fallback();
        });

        await page.goto('/journal');
        await page.waitForLoadState('load');
        await page.getByRole('button', { name: 'New Entry' }).click();
        const text = `Moenie verloor nie ${marker}`;
        await editor(page).fill(text);

        const failure = page.getByTestId('journal-save-failure');
        await expect(failure).toBeVisible({ timeout: 15_000 });
        await expect(failure).toContainText(
          status === 401 ? 'Your session ended' : 'Your subscription is not active',
        );
        await expect(failure).toContainText('The text stays on this device');
        await expect(editor(page)).toHaveValue(text);
        expect(new URL(page.url()).pathname).toBe('/journal');
        await proof(page, `${status} on autosave: text kept, reason shown`);

        // The session comes back: the next edit saves everything.
        refuse = false;
        await editor(page).fill(`${text}!`);
        await expect(page.getByText('Draft saved')).toBeVisible({ timeout: 15_000 });
        await expect
          .poll(async () => (await entriesWith(page, marker)).map((e) => e.body))
          .toEqual([`${text}!`]);
        await cleanUp(page, marker);
      });
    }

    test('saves never overlap, so a slow save cannot land after a newer one', async ({ page }) => {
      const marker = `order-${Date.now()}`;
      const created = await page.request.post(apiUrl('/api/journal'), {
        data: { body: `Begin ${marker}` },
      });
      expect(created.ok()).toBeTruthy();

      let inFlight = 0;
      let maxInFlight = 0;
      let puts = 0;
      await page.route(journalApi, async (route) => {
        const req = route.request();
        if (!isUpdate(req.method(), req.url())) return route.fallback();
        puts += 1;
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        // The first save is slow (4 s). Later ones are fast.
        if (puts === 1) await sleep(4000);
        try {
          const response = await route.fetch();
          await route.fulfill({ response });
        } finally {
          inFlight -= 1;
        }
      });

      await page.goto('/journal');
      await page.waitForLoadState('load');
      await page.getByTestId('journal-timeline').getByText(`Begin ${marker}`).click();

      const first = page.waitForRequest((r) => isUpdate(r.method(), r.url()));
      await editor(page).fill(`Begin ${marker} een`);
      await first;
      await editor(page).fill(`Begin ${marker} een twee`);
      // Let the second autosave timer fire while the first save is still held.
      await sleep(3500);

      await expect(page.getByText('Draft saved')).toBeVisible({ timeout: 20_000 });
      expect(maxInFlight).toBe(1);
      await expect
        .poll(async () => (await entriesWith(page, marker)).map((e) => e.body))
        .toEqual([`Begin ${marker} een twee`]);
      await cleanUp(page, marker);
    });

    test('two tabs: the older tab gets a conflict and can keep its text', async ({ context }) => {
      const marker = `tabs-${Date.now()}`;
      const tabA = await context.newPage();
      const tabB = await context.newPage();
      await tabA.setViewportSize({ width: 1280, height: 800 });
      await tabB.setViewportSize({ width: 1280, height: 800 });
      await tabA.request.post(apiUrl('/api/journal'), { data: { body: `Gedeel ${marker}` } });

      for (const tab of [tabA, tabB]) {
        await tab.goto('/journal');
        await tab.waitForLoadState('load');
        await tab.getByTestId('journal-timeline').getByText(`Gedeel ${marker}`).click();
        await expect(editor(tab)).toHaveValue(`Gedeel ${marker}`);
      }

      await editor(tabA).fill(`Gedeel ${marker} van A`);
      await expect(tabA.getByText('Draft saved')).toBeVisible({ timeout: 15_000 });

      await editor(tabB).fill(`Gedeel ${marker} van B`);
      const failure = tabB.getByTestId('journal-save-failure');
      await expect(failure).toContainText('changed in another tab', { timeout: 15_000 });
      // B did not overwrite A.
      expect((await entriesWith(tabB, marker)).map((e) => e.body)).toEqual([
        `Gedeel ${marker} van A`,
      ]);
      await expect(editor(tabB)).toHaveValue(`Gedeel ${marker} van B`);
      await proof(tabB, 'two tabs: conflict in the older tab');

      await tabB.getByRole('button', { name: 'Keep my text' }).click();
      await expect(tabB.getByText('Draft saved')).toBeVisible({ timeout: 15_000 });
      await expect
        .poll(async () => (await entriesWith(tabB, marker)).map((e) => e.body))
        .toEqual([`Gedeel ${marker} van B`]);
      await cleanUp(tabB, marker);
    });
  });
});
