import '../test-guard';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { db } from '../db';
import app from './known-words';

const INTRUDER = 'known-words-route-intruder';

function reset() {
  db.prepare("DELETE FROM knownWords WHERE userId IN ('local', ?)").run(INTRUDER);
  db.prepare("DELETE FROM settings WHERE userId = 'local' AND key = 'targetLanguage'").run();
}

function post(body: unknown) {
  return app.request('/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('known-words route', () => {
  beforeEach(reset);
  afterEach(reset);

  test('GET returns only the requested language and current tenant', async () => {
    const insert = db.prepare(
      'INSERT INTO knownWords (userId, word, language, state) VALUES (?, ?, ?, ?)',
    );
    insert.run('local', 'huis', 'af', 'known');
    insert.run('local', 'haus', 'de', 'level2');
    insert.run(INTRUDER, 'geheim', 'af', 'ignored');

    expect(await (await app.request('/?language=af')).json()).toEqual({ huis: 'known' });
    expect(await (await app.request('/?language=de')).json()).toEqual({ haus: 'level2' });
  });

  test('POST folds duplicate keys, applies the final state, and cannot overwrite another tenant', async () => {
    db.prepare(
      "INSERT INTO knownWords (userId, word, language, state) VALUES (?, 'huis', 'af', 'ignored')",
    ).run(INTRUDER);

    const response = await post({
      language: 'af',
      updates: [
        { word: 'HUIS', state: 'level1' },
        { word: 'huis', state: 'known' },
      ],
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, count: 2 });
    expect(
      db
        .prepare(
          "SELECT userId, word, language, state FROM knownWords WHERE word = 'huis' ORDER BY userId",
        )
        .all(),
    ).toEqual([
      { userId: INTRUDER, word: 'huis', language: 'af', state: 'ignored' },
      { userId: 'local', word: 'huis', language: 'af', state: 'known' },
    ]);
  });

  test('omitted language resolves from the current user setting', async () => {
    db.prepare('INSERT INTO settings (userId, key, value) VALUES (?, ?, ?)').run(
      'local',
      'targetLanguage',
      '"de"',
    );

    const response = await post({ updates: [{ word: 'HAUS', state: 'known' }] });

    expect(response.status).toBe(200);
    expect(
      db.prepare("SELECT word, language, state FROM knownWords WHERE userId = 'local'").get(),
    ).toEqual({ word: 'haus', language: 'de', state: 'known' });
  });

  test('POST with onlyNew writes absent and new words and keeps every other state', async () => {
    const insert = db.prepare(
      "INSERT INTO knownWords (userId, word, language, state) VALUES ('local', ?, 'af', ?)",
    );
    insert.run('een', 'new');
    insert.run('twee', 'level1');
    insert.run('drie', 'level4');
    insert.run('vier', 'known');
    insert.run('vyf', 'ignored');

    const response = await post({
      language: 'af',
      onlyNew: true,
      updates: ['een', 'Twee', 'drie', 'vier', 'VYF', 'ses'].map((word) => ({
        word,
        state: 'known',
      })),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, count: 2, words: ['een', 'ses'] });
    expect(
      db.prepare("SELECT word, state FROM knownWords WHERE userId = 'local' ORDER BY word").all(),
    ).toEqual([
      { word: 'drie', state: 'level4' },
      { word: 'een', state: 'known' },
      { word: 'ses', state: 'known' },
      { word: 'twee', state: 'level1' },
      { word: 'vier', state: 'known' },
      { word: 'vyf', state: 'ignored' },
    ]);
  });

  test('POST with onlyNew accepts a lesson-sized list of 5,000 words in one request', async () => {
    const updates = Array.from({ length: 5_000 }, (_, i) => ({
      word: `woord${i}`,
      state: 'known',
    }));

    const response = await post({ language: 'af', onlyNew: true, updates });

    expect(response.status).toBe(200);
    expect((await response.json()).count).toBe(5_000);
    expect(
      db
        .prepare("SELECT COUNT(*) AS n FROM knownWords WHERE userId = 'local' AND state = 'known'")
        .get(),
    ).toEqual({ n: 5_000 });
  });

  test('POST without onlyNew still overwrites an existing state', async () => {
    db.prepare(
      "INSERT INTO knownWords (userId, word, language, state) VALUES ('local', 'huis', 'af', 'level2')",
    ).run();

    const response = await post({ language: 'af', updates: [{ word: 'huis', state: 'known' }] });

    expect(response.status).toBe(200);
    expect(
      db.prepare("SELECT state FROM knownWords WHERE userId = 'local' AND word = 'huis'").get(),
    ).toEqual({ state: 'known' });
  });

  test.each([
    ['a non-boolean onlyNew', { onlyNew: 'yes', updates: [{ word: 'huis', state: 'known' }] }],
    ['a missing updates array', {}],
    ['a non-array updates value', { updates: 'all' }],
    ['a non-string word', { updates: [{ word: 42, state: 'known' }] }],
    ['an invalid state', { updates: [{ word: 'huis', state: 'mastered' }] }],
    ['an unsupported language', { language: 'xx', updates: [] }],
  ])('rejects %s without writing', async (_label, body) => {
    const response = await post(body);

    expect(response.status).toBe(400);
    expect(db.prepare("SELECT COUNT(*) AS n FROM knownWords WHERE userId = 'local'").get()).toEqual(
      { n: 0 },
    );
  });
});
