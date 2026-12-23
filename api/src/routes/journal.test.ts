import '../test-guard';
import { describe, test, expect, beforeEach, afterEach, mock, setSystemTime } from 'bun:test';
import { db, type JournalEntryRow } from '../db';
import { getTodayDate } from '../lib/dates';
import { LOCAL_USER_ID } from '../lib/user';
import {
  makeEntitlements,
  NO_STORAGE_LIMITS,
  setEntitlementsEngineForTests,
  type PlanLimits,
} from '../lib/entitlements';
import * as journalCorrect from '../lib/journal-correct';

// Make the LLM correction deterministic so the /:id/correct flow is testable.
// The mock replaces the module for the whole test process, so it keeps the
// other exports. Without them, a test file that runs after this one and
// imports a prompt builder fails with "Export named ... not found".
const realJournalCorrect = { ...journalCorrect };
let beforeCorrectionReturns: (() => Promise<void>) | null = null;
mock.module('../lib/journal-correct', () => ({
  ...realJournalCorrect,
  correctJournalText: async () => {
    await beforeCorrectionReturns?.();
    return {
      correctedBody: 'Reggestelde teks.',
      corrections: [{ original: 'fout', corrected: 'reg', explanation: 'x', type: 'spelling' }],
      critique: {
        strengths: ['Clear sentence rhythm.'],
        weaknesses: ['Verb agreement needs work.'],
      },
    };
  },
}));

const { default: app } = await import('../routes/journal');

function setLang(code: string) {
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
    'targetLanguage',
    JSON.stringify(code),
  );
}

function reset() {
  db.prepare('DELETE FROM journal_entries').run();
  db.prepare("DELETE FROM usage_counters WHERE userId = 'local'").run();
  db.prepare("DELETE FROM settings WHERE key = 'targetLanguage'").run();
}

function insertEntry(
  id: string,
  body: string,
  entryDate: string,
  status = 'draft',
  createdAt?: string,
) {
  const now = createdAt || new Date().toISOString();
  const wordCount = body.trim().split(/\s+/).filter(Boolean).length;
  db.prepare(
    `INSERT INTO journal_entries (id, body, status, wordCount, entryDate, language, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, 'af', ?, ?)`,
  ).run(id, body, status, wordCount, entryDate, now, now);
}

describe('journal route', () => {
  beforeEach(() => {
    reset();
    setLang('af');
  });
  afterEach(reset);

  test('GET / returns entries newest-first', async () => {
    insertEntry('a', 'Dag een', '2026-01-01', 'draft', '2026-01-01T10:00:00Z');
    insertEntry('b', 'Dag twee', '2026-01-02', 'draft', '2026-01-02T10:00:00Z');
    const res = await app.request('/?language=af');
    expect(res.status).toBe(200);
    const data = (await res.json()) as { id: string }[];
    expect(data.map((e) => e.id)).toEqual(['b', 'a']);
  });

  test('GET /?date= filters by date, newest-first', async () => {
    insertEntry('a', 'Morning', '2026-03-15', 'draft', '2026-03-15T08:00:00Z');
    insertEntry('b', 'Evening', '2026-03-15', 'draft', '2026-03-15T20:00:00Z');
    insertEntry('c', 'Other day', '2026-03-16', 'draft', '2026-03-16T10:00:00Z');
    const res = await app.request('/?language=af&date=2026-03-15');
    const data = (await res.json()) as { id: string }[];
    expect(data.map((e) => e.id)).toEqual(['b', 'a']);
  });

  // 08:00 on 19 Dec in Sydney (UTC+11) is still 18 Dec in UTC.
  const SYDNEY_MORNING = new Date('2026-12-18T21:00:00Z');

  async function postWithoutEntryDate(headers: Record<string, string> = {}) {
    const res = await app.request('/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ body: 'Goeie môre.', language: 'af' }),
    });
    return (await res.json()) as { entryDate: string };
  }

  test('POST / without entryDate dates the entry in the timezone setting', async () => {
    setSystemTime(SYDNEY_MORNING);
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('timezone', ?)").run(
      JSON.stringify('Australia/Sydney'),
    );
    try {
      expect((await postWithoutEntryDate()).entryDate).toBe('2026-12-19');
    } finally {
      setSystemTime();
      db.prepare("DELETE FROM settings WHERE key = 'timezone'").run();
    }
  });

  test('POST / without entryDate falls back to the request zone when no setting is saved', async () => {
    setSystemTime(SYDNEY_MORNING);
    try {
      const entry = await postWithoutEntryDate({ 'X-Lector-Time-Zone': 'Australia/Sydney' });
      expect(entry.entryDate).toBe('2026-12-19');
    } finally {
      setSystemTime();
    }
  });

  test('POST / creates a draft with a computed wordCount', async () => {
    const res = await app.request('/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'Vandag was lekker.', entryDate: '2026-04-10', language: 'af' }),
    });
    expect(res.status).toBe(200);
    const { id, entryDate } = (await res.json()) as { id: string; entryDate: string };
    expect(entryDate).toBe('2026-04-10');
    const row = db.prepare('SELECT * FROM journal_entries WHERE id = ?').get(id) as Record<
      string,
      unknown
    >;
    expect(row.status).toBe('draft');
    expect(row.wordCount).toBe(3);
  });

  test('POST / and PUT /:id store a trimmed title, and blank clears it', async () => {
    const created = await app.request('/?language=af', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        body: 'Dag een',
        title: '  My eerste dag  ',
        entryDate: '2026-01-01',
      }),
    });
    expect(created.status).toBe(200);
    const { id } = (await created.json()) as { id: string };

    let res = await app.request(`/${id}?language=af`);
    expect(((await res.json()) as { title: string | null }).title).toBe('My eerste dag');

    // A saved entry locks its body but still takes a title.
    res = await app.request(`/${id}?language=af`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'submitted' }),
    });
    expect(res.status).toBe(200);
    res = await app.request(`/${id}?language=af`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Later titel' }),
    });
    expect(res.status).toBe(200);
    res = await app.request(`/${id}?language=af`);
    expect(((await res.json()) as { title: string | null }).title).toBe('Later titel');

    res = await app.request(`/${id}?language=af`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '   ' }),
    });
    expect(res.status).toBe(200);
    res = await app.request(`/${id}?language=af`);
    expect(((await res.json()) as { title: string | null }).title).toBeNull();

    res = await app.request(`/${id}?language=af`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'x'.repeat(121) }),
    });
    expect(res.status).toBe(400);
  });

  test('GET /:id returns 404 for a missing entry', async () => {
    expect((await app.request('/nope')).status).toBe(404);
  });

  test('PUT /:id updates a draft but rejects a submitted entry', async () => {
    insertEntry('d', 'Ou teks', '2026-06-01', 'draft');
    const ok = await app.request('/d', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'Opgedateer' }),
    });
    expect(ok.status).toBe(200);
    const updated = db.prepare('SELECT wordCount FROM journal_entries WHERE id = ?').get('d') as {
      wordCount: number;
    };
    expect(updated.wordCount).toBe(1);

    insertEntry('s', 'Submitted', '2026-06-01', 'submitted');
    const rejected = await app.request('/s', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'verander' }),
    });
    expect(rejected.status).toBe(400);
  });

  test('DELETE /:id removes the entry (404 when missing)', async () => {
    insertEntry('x', 'Te verwyder', '2026-07-01');
    expect((await app.request('/x', { method: 'DELETE' })).status).toBe(200);
    expect(db.prepare('SELECT id FROM journal_entries WHERE id = ?').get('x')).toBeNull();
    expect((await app.request('/nope', { method: 'DELETE' })).status).toBe(404);
  });

  test('POST /:id/correct saves the correction and marks the entry submitted', async () => {
    insertEntry('c1', 'Ek het fout gemaak.', '2026-08-01', 'draft');
    const res = await app.request('/c1/correct', { method: 'POST' });
    expect(res.status).toBe(200);
    const row = db.prepare('SELECT * FROM journal_entries WHERE id = ?').get('c1') as Record<
      string,
      unknown
    >;
    expect(row.status).toBe('submitted');
    expect(row.correctedBody).toBe('Reggestelde teks.');
    expect(JSON.parse(row.corrections as string)).toHaveLength(1);
  });

  /** A cloud plan with one LLM request per month. */
  function singleRequestEngine(overrides: Partial<PlanLimits> = {}) {
    const limits: PlanLimits = {
      ...NO_STORAGE_LIMITS,
      phraseSelectionWords: 9,
      journalWordsPerMonth: 5_000,
      maxCollections: 50,
      maxLessons: 1_000,
      llmRequestsPerMonth: 1,
      ttsCharsPerMonth: 1,
      wordGlossesPerMonth: 1,
      phraseTranslationsPerDay: null,
      contextTranslationsPerDay: null,
      audioTranscriptionMinutesPerMonth: null,
      ...overrides,
    };
    return makeEntitlements({
      enforced: true,
      freeTierEnabled: true,
      exemptEmails: new Set(),
      prices: [],
      planLimits: { free: limits, cloud: limits, plus: limits },
      resolveEmail: () => null,
      isByok: () => false,
      compedPlan: () => 'cloud',
      now: () => new Date('2026-08-01T12:00:00Z'),
    });
  }

  test('POST /:id/correct counts the LLM usage when the entry changed during the run', async () => {
    const engine = singleRequestEngine();
    const restoreEngine = setEntitlementsEngineForTests(engine);
    insertEntry('conflict', 'Ek is moeg', '2026-08-01', 'draft');
    beforeCorrectionReturns = async () => {
      db.prepare("UPDATE journal_entries SET body = 'Ek is baie moeg' WHERE id = 'conflict'").run();
    };

    try {
      const response = await app.request('/conflict/correct', { method: 'POST' });
      expect(response.status).toBe(409);
      expect(engine.getUsage('local', 'llmRequestsPerMonth')).toBe(1);
    } finally {
      beforeCorrectionReturns = null;
      restoreEngine();
    }
  });

  test('POST /:id/correct refunds LLM usage when correction storage is over cap', async () => {
    const engine = singleRequestEngine({ maxJournalEntryBytes: 1 });
    const restoreEngine = setEntitlementsEngineForTests(engine);
    insertEntry('over-cap', 'Ek het fout gemaak.', '2026-08-01', 'draft');

    try {
      const response = await app.request('/over-cap/correct', { method: 'POST' });
      expect(response.status).toBe(429);
      expect(await response.json()).toMatchObject({
        error: 'plan_limit',
        metric: 'maxJournalEntryBytes',
      });
      expect(engine.getUsage('local', 'llmRequestsPerMonth')).toBe(0);
      expect(
        db.prepare("SELECT status, correctedBody FROM journal_entries WHERE id = 'over-cap'").get(),
      ).toEqual({ status: 'draft', correctedBody: null });
    } finally {
      restoreEngine();
    }
  });

  test('POST /:id/correct 404s for a missing entry', async () => {
    expect((await app.request('/nope/correct', { method: 'POST' })).status).toBe(404);
  });

  test('PUT /:id can submit a draft without a correction run', async () => {
    insertEntry('save-1', 'Vandag was stil.', '2026-09-01', 'draft');
    const res = await app.request('/save-1', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'Vandag was stil.', status: 'submitted' }),
    });
    expect(res.status).toBe(200);
    const row = db.prepare('SELECT * FROM journal_entries WHERE id = ?').get('save-1') as Record<
      string,
      unknown
    >;
    expect(row.status).toBe('submitted');
    expect(row.corrections).toBeNull();
    expect(row.body).toBe('Vandag was stil.');
  });

  test('GET /:id treats null corrections as no run and [] as a clean result', async () => {
    insertEntry('null-c', 'Geen toets nog.', '2026-09-01', 'submitted');
    const unread = await app.request('/null-c?language=af');
    expect(unread.status).toBe(200);
    expect(((await unread.json()) as { corrections: unknown }).corrections).toBeNull();

    db.prepare("UPDATE journal_entries SET corrections = '[]' WHERE id = 'null-c'").run();
    const clean = await app.request('/null-c?language=af');
    expect(((await clean.json()) as { corrections: unknown }).corrections).toEqual([]);
  });

  test('PUT /:id stores a revision after a correction and does not call the model', async () => {
    insertEntry('rev-1', 'Ek het fout gemaak.', '2026-09-01', 'draft');
    const correct = await app.request('/rev-1/correct', { method: 'POST' });
    expect(correct.status).toBe(200);

    const res = await app.request('/rev-1', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision: 'Ek het dit reg gemaak.' }),
    });
    expect(res.status).toBe(200);
    const row = db
      .prepare('SELECT revision, status FROM journal_entries WHERE id = ?')
      .get('rev-1') as { revision: string; status: string };
    expect(row.revision).toBe('Ek het dit reg gemaak.');
    expect(row.status).toBe('submitted');
  });

  test('PUT /:id rejects a revision before a correction run', async () => {
    insertEntry('rev-early', 'Wag nog.', '2026-09-01', 'submitted');
    const res = await app.request('/rev-early', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision: 'Te vroeg.' }),
    });
    expect(res.status).toBe(400);
  });

  test('POST /:id/correct stores critique and refuses a second run', async () => {
    insertEntry('crit-1', 'Ek het fout gemaak.', '2026-09-01', 'submitted');
    const first = await app.request('/crit-1/correct', { method: 'POST' });
    expect(first.status).toBe(200);
    const payload = (await first.json()) as {
      critique: { strengths: string[]; weaknesses: string[] };
    };
    expect(payload.critique.strengths).toHaveLength(1);
    const row = db.prepare('SELECT critique FROM journal_entries WHERE id = ?').get('crit-1') as {
      critique: string;
    };
    expect(JSON.parse(row.critique).weaknesses[0]).toContain('Verb agreement');

    const second = await app.request('/crit-1/correct', { method: 'POST' });
    expect(second.status).toBe(400);
  });

  test('GET /stats counts submitted words only', async () => {
    const today = getTodayDate(LOCAL_USER_ID);
    const thisMonth = `${today.slice(0, 7)}-15`;
    const lastYear = `${Number(today.slice(0, 4)) - 1}-06-15`;
    insertEntry('w-month', 'one two three', thisMonth, 'submitted');
    insertEntry('w-old', 'four five', lastYear, 'submitted');
    insertEntry('w-draft', 'draft words here', thisMonth, 'draft');

    const res = await app.request('/stats?language=af');
    expect(res.status).toBe(200);
    const data = (await res.json()) as { month: number; year: number; lifetime: number };
    expect(data.month).toBe(3);
    expect(data.year).toBe(3);
    expect(data.lifetime).toBe(5);
  });
});

describe('journal data safety (#616)', () => {
  beforeEach(() => {
    reset();
    setLang('af');
  });
  afterEach(reset);

  const put = (id: string, payload: unknown) =>
    app.request(`/${id}?language=af`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  const stored = (id: string) =>
    db.prepare('SELECT * FROM journal_entries WHERE id = ?').get(id) as JournalEntryRow;

  test('create and update return the updatedAt the server stored', async () => {
    const created = await app.request('/?language=af', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: 'Een', language: 'af' }),
    });
    const { id, updatedAt } = (await created.json()) as { id: string; updatedAt: string };
    expect(updatedAt).toBe(stored(id).updatedAt);

    const res = await put(id, { body: 'Een twee', baseUpdatedAt: updatedAt });
    expect(res.status).toBe(200);
    const next = (await res.json()) as { updatedAt: string };
    expect(next.updatedAt).toBe(stored(id).updatedAt);
  });

  test('a write based on an old updatedAt gets 409 and changes nothing', async () => {
    insertEntry('e1', 'Eerste weergawe', '2026-03-15', 'draft', '2026-03-15T10:00:00.000Z');
    // Another tab saved since this tab last read the row.
    db.prepare("UPDATE journal_entries SET body = 'Nuwer teks', updatedAt = ? WHERE id = 'e1'").run(
      '2026-03-15T10:05:00.000Z',
    );

    const res = await put('e1', {
      body: 'Ou oortjie se teks',
      title: 'Ou titel',
      baseUpdatedAt: '2026-03-15T10:00:00.000Z',
    });
    expect(res.status).toBe(409);
    const payload = (await res.json()) as {
      code: string;
      entry: { body: string; updatedAt: string };
    };
    expect(payload.code).toBe('journal_conflict');
    expect(payload.entry).toMatchObject({
      body: 'Nuwer teks',
      updatedAt: '2026-03-15T10:05:00.000Z',
    });
    expect(stored('e1')).toMatchObject({ body: 'Nuwer teks', title: null });
  });

  test('the current updatedAt passes, and a write without one still works', async () => {
    insertEntry('e1', 'Teks', '2026-03-15', 'draft', '2026-03-15T10:00:00.000Z');
    let res = await put('e1', { body: 'Teks een', baseUpdatedAt: '2026-03-15T10:00:00.000Z' });
    expect(res.status).toBe(200);
    res = await put('e1', { body: 'Teks twee' });
    expect(res.status).toBe(200);
    expect(stored('e1').body).toBe('Teks twee');
    res = await put('e1', { body: 'x', baseUpdatedAt: 5 });
    expect(res.status).toBe(400);
  });

  test('one row with unreadable JSON does not fail the list or the entry', async () => {
    insertEntry('good', 'Goed', '2026-03-15', 'submitted');
    insertEntry('bad', 'Sleg', '2026-03-16', 'submitted');
    db.prepare(
      "UPDATE journal_entries SET corrections = 'not json', critique = '{broken' WHERE id = 'bad'",
    ).run();
    db.prepare(`UPDATE journal_entries SET corrections = '[]', critique = ? WHERE id = 'good'`).run(
      JSON.stringify({ strengths: ['Mooi'], weaknesses: [] }),
    );

    const list = await app.request('/?language=af');
    expect(list.status).toBe(200);
    const rows = (await list.json()) as Array<{
      id: string;
      corrections: unknown;
      critique: unknown;
    }>;
    expect(rows.find((r) => r.id === 'bad')).toMatchObject({ corrections: null, critique: null });
    expect(rows.find((r) => r.id === 'good')).toMatchObject({
      corrections: [],
      critique: { strengths: ['Mooi'], weaknesses: [] },
    });

    const one = await app.request('/bad?language=af');
    expect(one.status).toBe(200);
  });

  test('a correction that finishes after an edit is not stored on the new text', async () => {
    insertEntry('race', 'Ek is moeg', '2026-03-15', 'draft');
    beforeCorrectionReturns = async () => {
      expect((await put('race', { body: 'Ek is baie moeg' })).status).toBe(200);
    };
    try {
      const res = await app.request('/race/correct', { method: 'POST' });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'journal_conflict' });
    } finally {
      beforeCorrectionReturns = null;
    }
    expect(stored('race')).toMatchObject({
      body: 'Ek is baie moeg',
      correctedBody: null,
      corrections: null,
      status: 'draft',
    });
  });

  test('a correction of an entry that was deleted during the run returns 404', async () => {
    insertEntry('gone', 'Ek is moeg', '2026-03-15', 'draft');
    beforeCorrectionReturns = async () => {
      expect((await app.request('/gone', { method: 'DELETE' })).status).toBe(200);
    };
    try {
      const res = await app.request('/gone/correct', { method: 'POST' });
      expect(res.status).toBe(404);
    } finally {
      beforeCorrectionReturns = null;
    }
  });

  test('a draft that already has a correction keeps its text', async () => {
    insertEntry('d1', 'Ek is moeg', '2026-03-15', 'draft');
    db.prepare(
      "UPDATE journal_entries SET corrections = '[]', correctedBody = 'Ek is moeg.' WHERE id = 'd1'",
    ).run();
    const res = await put('d1', { body: 'Heeltemal nuwe teks' });
    expect(res.status).toBe(400);
    expect(stored('d1')).toMatchObject({ body: 'Ek is moeg', corrections: '[]' });
    // The title is metadata and can still change.
    expect((await put('d1', { title: 'Titel' })).status).toBe(200);
  });

  test('a create with a client id is idempotent: the second send finds the same row', async () => {
    const send = (body: string) =>
      app.request('/?language=af', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'page-1234abcd', body, language: 'af' }),
      });
    const first = await send('Hallo');
    expect(first.status).toBe(200);
    const again = await send('Hallo wereld');
    expect(again.status).toBe(200);
    const payload = (await again.json()) as { id: string; existing: { body: string } };
    expect(payload.id).toBe('page-1234abcd');
    expect(payload.existing.body).toBe('Hallo');
    expect(db.prepare('SELECT COUNT(*) AS n FROM journal_entries').get()).toEqual({ n: 1 });

    const bad = await app.request('/?language=af', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'x y', body: 'a', language: 'af' }),
    });
    expect(bad.status).toBe(400);
  });
});
