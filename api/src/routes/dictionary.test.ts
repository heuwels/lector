import '../test-guard';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import fs from 'fs';
import path from 'path';
import { db } from '../db';
import { dictionaryPath, invalidateDictionaryCache } from '../lib/dictionary-db';
import { makeDictionaryRoutes } from './dictionary';

const app = makeDictionaryRoutes((c) => c?.req.header('x-test-user') || 'alice');

function request(userId: string, path: string, init?: RequestInit) {
  return app.request(path, {
    ...init,
    headers: { ...Object.fromEntries(new Headers(init?.headers)), 'x-test-user': userId },
  });
}

function reset() {
  db.prepare('DELETE FROM cached_senses').run();
  db.prepare('DELETE FROM cached_related_forms').run();
  db.prepare('DELETE FROM cached_entries').run();
  db.prepare("DELETE FROM settings WHERE key = 'targetLanguage'").run();
  db.prepare("DELETE FROM dailyStats WHERE userId IN ('alice', 'bob', 'charlie')").run();
}

describe('dictionary accepted cache routes', () => {
  beforeEach(reset);
  afterEach(reset);

  test('owners see only their accepted sense for the same word and language', async () => {
    for (const [userId, gloss] of [
      ['alice', 'Alice meaning'],
      ['bob', 'Bob meaning'],
    ] as const) {
      const response = await request(userId, '/cache', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          word: 'zzrouteword',
          language: 'af',
          senses: [{ partOfSpeech: 'noun', gloss }],
          sourceSentence: `${userId} private sentence`,
        }),
      });
      expect(response.status).toBe(200);
    }

    const alice = await (await request('alice', '/lookup?word=zzrouteword&language=af')).json();
    const bob = await (await request('bob', '/lookup?word=zzrouteword&language=af')).json();
    const stranger = await (
      await request('charlie', '/lookup?word=zzrouteword&language=af')
    ).json();
    expect(alice.entry.senses[0].gloss).toBe('Alice meaning');
    expect(bob.entry.senses[0].gloss).toBe('Bob meaning');
    expect(stranger.entry).toBeNull();
  });

  test('omitted language resolves from the owner setting', async () => {
    db.prepare('INSERT INTO settings (userId, key, value) VALUES (?, ?, ?)').run(
      'alice',
      'targetLanguage',
      '"de"',
    );
    const response = await request('alice', '/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        word: 'zzdeutsch',
        senses: [{ partOfSpeech: 'noun', gloss: 'German sense' }],
      }),
    });
    expect(response.status).toBe(200);
    expect(
      db
        .prepare('SELECT language FROM cached_entries WHERE userId = ? AND word = ?')
        .get('alice', 'zzdeutsch'),
    ).toEqual({ language: 'de' });
  });

  test('rejects malformed nested content before writing', async () => {
    const response = await request('alice', '/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        word: 'zzinvalid',
        language: 'af',
        senses: [{ partOfSpeech: 'noun', gloss: 'x'.repeat(513) }],
      }),
    });
    expect(response.status).toBe(400);
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM cached_entries WHERE userId = ?').get('alice'),
    ).toEqual({ n: 0 });
  });

  test('rejects an oversized body before JSON parsing or writing', async () => {
    const response = await request('alice', '/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ignored: 'x'.repeat(300 * 1024) }),
    });
    expect(response.status).toBe(413);
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM cached_entries WHERE userId = ?').get('alice'),
    ).toEqual({ n: 0 });
  });

  test('rejects a missing lookup word and returns a clean miss without recording study', async () => {
    const missing = await request('alice', '/lookup?language=af');
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({ error: 'Word is required' });

    const miss = await request('alice', '/lookup?word=zzmissing&language=af');
    expect(miss.status).toBe(200);
    expect(await miss.json()).toEqual({ entry: null });
    expect(db.prepare("SELECT COUNT(*) AS n FROM dailyStats WHERE userId = 'alice'").get()).toEqual(
      { n: 0 },
    );
  });

  test('a cache hit records the lookup on the resolved language row', async () => {
    const cached = await request('alice', '/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        word: 'zzstudied',
        language: 'af',
        senses: [{ partOfSpeech: 'noun', gloss: 'studied meaning' }],
      }),
    });
    expect(cached.status).toBe(200);

    const lookup = await request('alice', '/lookup?word=zzstudied&language=af');

    expect(lookup.status).toBe(200);
    expect(
      db
        .prepare(
          "SELECT language, dictionaryLookups FROM dailyStats WHERE userId = 'alice' ORDER BY date DESC LIMIT 1",
        )
        .get(),
    ).toEqual({ language: 'af', dictionaryLookups: 1 });
  });

  test('rejects malformed JSON before any cache write', async () => {
    const response = await request('alice', '/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{',
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Malformed JSON body' });
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM cached_entries WHERE userId = 'alice'").get(),
    ).toEqual({ n: 0 });
  });
});

describe('gloss caches are bypassed for a non-English gloss language (#583)', () => {
  const PREVIEW_ENV = 'LECTOR_PREVIEW_GLOSS_LANGUAGES';
  const savedPreview = process.env[PREVIEW_ENV];

  function clean() {
    reset();
    db.prepare(
      "DELETE FROM settings WHERE key IN ('glossLanguage', 'glossLanguageOverrides') AND userId IN ('alice', 'bob')",
    ).run();
    if (savedPreview === undefined) delete process.env[PREVIEW_ENV];
    else process.env[PREVIEW_ENV] = savedPreview;
  }
  beforeEach(clean);
  afterEach(clean);

  function setOverrides(userId: string, overrides: Record<string, string>) {
    db.prepare('INSERT OR REPLACE INTO settings (userId, key, value) VALUES (?, ?, ?)').run(
      userId,
      'glossLanguageOverrides',
      JSON.stringify(overrides),
    );
  }

  function cache(userId: string, word: string, language: string, gloss: string) {
    return request(userId, '/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ word, language, senses: [{ partOfSpeech: 'noun', gloss }] }),
    });
  }

  function storedRows(userId: string, word: string) {
    return db
      .prepare('SELECT language FROM cached_entries WHERE userId = ? AND word = ?')
      .all(userId, word) as Array<{ language: string }>;
  }

  test('a write in a Spanish-gloss language stores nothing and says so', async () => {
    process.env[PREVIEW_ENV] = 'es';
    setOverrides('alice', { af: 'es' });

    const response = await cache('alice', 'zzglossword', 'af', 'perro');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ word: 'zzglossword', cached: false });
    expect(storedRows('alice', 'zzglossword')).toEqual([]);
  });

  test('an English-gloss language in the same account still writes', async () => {
    process.env[PREVIEW_ENV] = 'es';
    setOverrides('alice', { af: 'es' });

    const response = await cache('alice', 'zzglossword', 'nl', 'dog');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ word: 'zzglossword' });
    expect(storedRows('alice', 'zzglossword')).toEqual([{ language: 'nl' }]);
  });

  test('a read in a Spanish-gloss language never serves an English row', async () => {
    expect((await cache('alice', 'zzglossword', 'af', 'dog')).status).toBe(200);
    const before = await (await request('alice', '/lookup?word=zzglossword&language=af')).json();
    expect(before.entry.senses[0].gloss).toBe('dog');

    process.env[PREVIEW_ENV] = 'es';
    setOverrides('alice', { af: 'es' });
    const during = await (await request('alice', '/lookup?word=zzglossword&language=af')).json();
    expect(during.entry).toBeNull();

    delete process.env[PREVIEW_ENV];
    const after = await (await request('alice', '/lookup?word=zzglossword&language=af')).json();
    expect(after.entry.senses[0].gloss).toBe('dog');
  });

  test('a stored override the env no longer offers uses the caches again', async () => {
    setOverrides('alice', { af: 'es' });
    const response = await cache('alice', 'zzglossword', 'af', 'dog');
    expect(await response.json()).toEqual({ word: 'zzglossword' });
    expect(storedRows('alice', 'zzglossword')).toEqual([{ language: 'af' }]);
  });
});

describe('a pair dictionary answers a non-English gloss language (#586)', () => {
  const PREVIEW_ENV = 'LECTOR_PREVIEW_GLOSS_LANGUAGES';
  const savedPreview = process.env[PREVIEW_ENV];
  const savedDictDir = process.env.DICT_DIR;
  const FIXTURE_DIR = path.resolve('.test-data', 'dict-pair-fixture');
  const PAIR_KEYS = ['en', 'en-es', 'en-fr'];

  // English headwords with Spanish glosses, in the shape build-dictionary.ts writes.
  function writePairFixture() {
    fs.mkdirSync(FIXTURE_DIR, { recursive: true });
    const dbPath = path.join(FIXTURE_DIR, 'dictionary-en-es.db');
    fs.rmSync(dbPath, { force: true });
    const pair = new Database(dbPath);
    pair.exec(`
      CREATE TABLE entries (word TEXT PRIMARY KEY, rank INTEGER, ipa TEXT, etymology TEXT);
      CREATE TABLE senses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        word TEXT NOT NULL, pos TEXT, gloss TEXT NOT NULL, sort_order INTEGER DEFAULT 0
      );
      CREATE TABLE related_forms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        word TEXT NOT NULL, related_word TEXT NOT NULL, relation TEXT NOT NULL
      );
      CREATE TABLE inflections (
        inflected_form TEXT NOT NULL, lemma TEXT NOT NULL, type TEXT,
        PRIMARY KEY (inflected_form, lemma)
      );
    `);
    pair.prepare('INSERT INTO entries (word, ipa) VALUES (?, ?)').run('water', '/ˈwɔː.tə(ɹ)/');
    pair.prepare('INSERT INTO entries (word) VALUES (?)').run('run');
    const sense = pair.prepare(
      'INSERT INTO senses (word, pos, gloss, sort_order) VALUES (?, ?, ?, ?)',
    );
    sense.run('water', 'noun', 'Agua.', 0);
    sense.run('water', 'verb', 'Regar.', 1);
    sense.run('run', 'verb', 'Correr.', 0);
    pair
      .prepare('INSERT INTO inflections (inflected_form, lemma, type) VALUES (?, ?, ?)')
      .run('ran', 'run', 'past');
    pair.close();
  }

  function clean() {
    reset();
    db.prepare(
      "DELETE FROM settings WHERE key IN ('glossLanguage', 'glossLanguageOverrides') AND userId IN ('alice', 'bob')",
    ).run();
    if (savedPreview === undefined) delete process.env[PREVIEW_ENV];
    else process.env[PREVIEW_ENV] = savedPreview;
  }

  beforeAll(() => {
    writePairFixture();
    process.env.DICT_DIR = FIXTURE_DIR;
    for (const key of PAIR_KEYS) invalidateDictionaryCache(key);
  });
  afterAll(() => {
    if (savedDictDir === undefined) delete process.env.DICT_DIR;
    else process.env.DICT_DIR = savedDictDir;
    for (const key of PAIR_KEYS) invalidateDictionaryCache(key);
  });
  beforeEach(clean);
  afterEach(clean);

  function setOverrides(userId: string, overrides: Record<string, string>) {
    db.prepare('INSERT OR REPLACE INTO settings (userId, key, value) VALUES (?, ?, ?)').run(
      userId,
      'glossLanguageOverrides',
      JSON.stringify(overrides),
    );
  }

  async function lookup(userId: string, word: string) {
    const response = await request(userId, `/lookup?word=${encodeURIComponent(word)}&language=en`);
    expect(response.status).toBe(200);
    return response.json();
  }

  function cacheEnglish(userId: string, word: string, gloss: string) {
    return request(userId, '/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ word, language: 'en', senses: [{ partOfSpeech: 'noun', gloss }] }),
    });
  }

  test('an English gloss keeps the old filename, another gloss appends its code', () => {
    expect(path.basename(dictionaryPath('es'))).toBe('dictionary-es.db');
    expect(path.basename(dictionaryPath('es', 'en'))).toBe('dictionary-es.db');
    expect(path.basename(dictionaryPath('en', 'es'))).toBe('dictionary-en-es.db');
  });

  test('English glossed in Spanish returns the Spanish sense from the pair dictionary', async () => {
    process.env[PREVIEW_ENV] = 'es';
    setOverrides('alice', { en: 'es' });

    const body = await lookup('alice', 'Water');
    // A hit with senses: the client shows it and does not ask the AI model.
    expect(body.entry).toEqual({
      word: 'water',
      ipa: '/ˈwɔː.tə(ɹ)/',
      senses: [
        { partOfSpeech: 'noun', gloss: 'Agua.' },
        { partOfSpeech: 'verb', gloss: 'Regar.' },
      ],
      source: 'dict',
    });
    expect(
      db
        .prepare(
          "SELECT dictionaryLookups FROM dailyStats WHERE userId = 'alice' AND language = 'en'",
        )
        .get(),
    ).toEqual({ dictionaryLookups: 1 });
  });

  test('an inflected form resolves to its lemma in the pair dictionary', async () => {
    process.env[PREVIEW_ENV] = 'es';
    setOverrides('alice', { en: 'es' });

    const body = await lookup('alice', 'ran');
    expect(body.entry.word).toBe('ran');
    expect(body.entry.senses[0].gloss).toBe('Correr.');
    expect(body.entry.lemmaInfo).toEqual({ stem: 'run', label: 'past form of' });
  });

  test('the pair lookup never reads the English cache', async () => {
    expect((await cacheEnglish('alice', 'zzpaironly', 'English meaning')).status).toBe(200);
    process.env[PREVIEW_ENV] = 'es';
    setOverrides('alice', { en: 'es' });

    expect(await lookup('alice', 'zzpaironly')).toEqual({ entry: null });
  });

  test('an English gloss ignores the pair dictionary, as on master', async () => {
    process.env[PREVIEW_ENV] = 'es';
    // No override: the account resolves English for en, and there is no dictionary-en.db.
    expect(await lookup('alice', 'water')).toEqual({ entry: null });

    expect((await cacheEnglish('alice', 'zzenglish', 'English meaning')).status).toBe(200);
    expect(await lookup('alice', 'zzenglish')).toEqual({
      entry: {
        word: 'zzenglish',
        senses: [{ partOfSpeech: 'noun', gloss: 'English meaning' }],
        source: 'cache',
      },
    });
  });

  test('a Spanish override the deployment does not offer falls back to English', async () => {
    setOverrides('alice', { en: 'es' });
    expect(await lookup('alice', 'water')).toEqual({ entry: null });
  });

  test('a pair with no dictionary misses and reads no cache, as on master', async () => {
    expect((await cacheEnglish('alice', 'zzfrench', 'English meaning')).status).toBe(200);
    process.env[PREVIEW_ENV] = 'es,fr';
    setOverrides('alice', { en: 'fr' });

    expect(await lookup('alice', 'water')).toEqual({ entry: null });
    expect(await lookup('alice', 'zzfrench')).toEqual({ entry: null });
    expect(db.prepare("SELECT COUNT(*) AS n FROM dailyStats WHERE userId = 'alice'").get()).toEqual(
      { n: 0 },
    );
  });
});
