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

describe('the accepted cache keeps each gloss language apart (#584)', () => {
  function clean() {
    reset();
    db.prepare(
      "DELETE FROM settings WHERE key IN ('glossLanguage', 'glossLanguageOverrides') AND userId IN ('alice', 'bob')",
    ).run();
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

  function cache(
    userId: string,
    word: string,
    language: string,
    gloss: string,
    extra: Record<string, unknown> = {},
  ) {
    return request(userId, '/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        word,
        language,
        senses: [{ partOfSpeech: 'noun', gloss }],
        ...extra,
      }),
    });
  }

  async function lookup(userId: string, word: string, language: string) {
    const response = await request(userId, `/lookup?word=${word}&language=${language}`);
    expect(response.status).toBe(200);
    return (await response.json()) as {
      entry: { senses: Array<{ gloss: string }>; source: string } | null;
    };
  }

  function storedRows(userId: string, word: string) {
    return db
      .prepare(
        'SELECT language, glossLanguage FROM cached_entries WHERE userId = ? AND word = ? ORDER BY language, glossLanguage',
      )
      .all(userId, word) as Array<{ language: string; glossLanguage: string }>;
  }

  function storedSenses(userId: string, word: string) {
    return db
      .prepare(
        'SELECT glossLanguage, gloss FROM cached_senses WHERE userId = ? AND word = ? ORDER BY glossLanguage',
      )
      .all(userId, word) as Array<{ glossLanguage: string; gloss: string }>;
  }

  test('an English meaning and a Spanish meaning for one word are two rows, and each read gets its own', async () => {
    expect((await cache('alice', 'zzglossword', 'af', 'dog')).status).toBe(200);
    expect((await lookup('alice', 'zzglossword', 'af')).entry?.senses[0].gloss).toBe('dog');

    setOverrides('alice', { af: 'es' });

    // The Spanish read does not get the English row.
    expect((await lookup('alice', 'zzglossword', 'af')).entry).toBeNull();

    const write = await cache('alice', 'zzglossword', 'af', 'perro');
    expect(write.status).toBe(200);
    expect(await write.json()).toEqual({ word: 'zzglossword' });
    expect(storedRows('alice', 'zzglossword')).toEqual([
      { language: 'af', glossLanguage: 'en' },
      { language: 'af', glossLanguage: 'es' },
    ]);
    expect(storedSenses('alice', 'zzglossword')).toEqual([
      { glossLanguage: 'en', gloss: 'dog' },
      { glossLanguage: 'es', gloss: 'perro' },
    ]);

    const spanish = await lookup('alice', 'zzglossword', 'af');
    expect(spanish.entry).toMatchObject({ senses: [{ gloss: 'perro' }], source: 'cache' });

    // Back to English: the English row is unchanged.
    setOverrides('alice', {});
    const english = await lookup('alice', 'zzglossword', 'af');
    expect(english.entry).toMatchObject({ senses: [{ gloss: 'dog' }], source: 'cache' });
  });

  test('a second Spanish write replaces only the Spanish row', async () => {
    expect((await cache('alice', 'zzglossword', 'af', 'dog')).status).toBe(200);
    setOverrides('alice', { af: 'es' });
    expect((await cache('alice', 'zzglossword', 'af', 'perro')).status).toBe(200);
    expect((await cache('alice', 'zzglossword', 'af', 'can')).status).toBe(200);

    expect(storedSenses('alice', 'zzglossword')).toEqual([
      { glossLanguage: 'en', gloss: 'dog' },
      { glossLanguage: 'es', gloss: 'can' },
    ]);
  });

  test('the server sets the gloss language, and a value from the client is not used', async () => {
    setOverrides('alice', { af: 'es' });

    const asFrench = await cache('alice', 'zzglossword', 'af', 'perro', { glossLanguage: 'fr' });
    expect(asFrench.status).toBe(200);
    const asEnglish = await cache('alice', 'zzglossword', 'nl', 'dog', { glossLanguage: 'es' });
    expect(asEnglish.status).toBe(200);

    expect(storedRows('alice', 'zzglossword')).toEqual([
      { language: 'af', glossLanguage: 'es' },
      { language: 'nl', glossLanguage: 'en' },
    ]);
  });

  test('a gloss language is per study language in one account', async () => {
    setOverrides('alice', { af: 'es' });

    expect((await cache('alice', 'zzglossword', 'nl', 'dog')).status).toBe(200);
    expect(storedRows('alice', 'zzglossword')).toEqual([{ language: 'nl', glossLanguage: 'en' }]);
    expect((await lookup('alice', 'zzglossword', 'nl')).entry?.senses[0].gloss).toBe('dog');
    expect((await lookup('alice', 'zzglossword', 'af')).entry).toBeNull();
  });

  test('two users with the same word and different gloss languages do not see the row of the other', async () => {
    setOverrides('alice', { af: 'es' });

    expect((await cache('alice', 'zzglossword', 'af', 'perro')).status).toBe(200);
    expect((await cache('bob', 'zzglossword', 'af', 'dog')).status).toBe(200);

    expect((await lookup('alice', 'zzglossword', 'af')).entry?.senses[0].gloss).toBe('perro');
    expect((await lookup('bob', 'zzglossword', 'af')).entry?.senses[0].gloss).toBe('dog');
  });
});

describe('a pair dictionary answers a non-English gloss language (#586)', () => {
  const savedDictDir = process.env.DICT_DIR;
  const FIXTURE_DIR = path.resolve('.test-data', 'dict-pair-fixture');
  const PAIR_KEYS = ['en', 'en-es', 'en-fr', 'es', 'es-lt', 'en-lt'];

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

    const spanishLithuanianPath = path.join(FIXTURE_DIR, 'dictionary-es-lt.db');
    fs.rmSync(spanishLithuanianPath, { force: true });
    const spanishLithuanian = new Database(spanishLithuanianPath);
    spanishLithuanian.exec(`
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
    spanishLithuanian.prepare('INSERT INTO entries (word) VALUES (?)').run('hola');
    spanishLithuanian
      .prepare('INSERT INTO senses (word, pos, gloss, sort_order) VALUES (?, ?, ?, ?)')
      .run('hola', '', 'labas; sveikas', 0);
    spanishLithuanian.close();

    // English headwords with Lithuanian glosses, in the shape
    // build-wikdict-en-lt.py writes, irregular forms included.
    const englishLithuanianPath = path.join(FIXTURE_DIR, 'dictionary-en-lt.db');
    fs.rmSync(englishLithuanianPath, { force: true });
    const englishLithuanian = new Database(englishLithuanianPath);
    englishLithuanian.exec(`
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
    englishLithuanian.prepare('INSERT INTO entries (word) VALUES (?)').run('hello');
    englishLithuanian.prepare('INSERT INTO entries (word) VALUES (?)').run('go');
    englishLithuanian.prepare('INSERT INTO entries (word) VALUES (?)').run('city');
    const englishSense = englishLithuanian.prepare(
      'INSERT INTO senses (word, pos, gloss, sort_order) VALUES (?, ?, ?, ?)',
    );
    englishSense.run('hello', '', 'labas; sveikas', 0);
    englishSense.run('go', 'verb', 'eiti', 0);
    englishSense.run('city', 'noun', 'miestas', 0);
    englishLithuanian
      .prepare('INSERT INTO inflections (inflected_form, lemma, type) VALUES (?, ?, ?)')
      .run('went', 'go', 'irregular,past');
    englishLithuanian.close();
  }

  function clean() {
    reset();
    db.prepare(
      "DELETE FROM settings WHERE key IN ('glossLanguage', 'glossLanguageOverrides') AND userId IN ('alice', 'bob')",
    ).run();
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

  async function lookup(userId: string, word: string, language = 'en') {
    const response = await request(
      userId,
      `/lookup?word=${encodeURIComponent(word)}&language=${language}`,
    );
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
    expect(path.basename(dictionaryPath('es', 'lt'))).toBe('dictionary-es-lt.db');
    expect(path.basename(dictionaryPath('en', 'lt'))).toBe('dictionary-en-lt.db');
  });

  test('English glossed in Spanish returns the Spanish sense from the pair dictionary', async () => {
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

  test('Spanish glossed in Lithuanian returns the pair dictionary entry', async () => {
    setOverrides('alice', { es: 'lt' });

    const body = await lookup('alice', 'Hola', 'es');
    expect(body.entry).toEqual({
      word: 'hola',
      senses: [{ partOfSpeech: '', gloss: 'labas; sveikas' }],
      source: 'dict',
    });
  });

  test('English glossed in Lithuanian returns the pair dictionary entry', async () => {
    setOverrides('alice', { en: 'lt' });

    const body = await lookup('alice', 'Hello');
    expect(body.entry).toEqual({
      word: 'hello',
      senses: [{ partOfSpeech: '', gloss: 'labas; sveikas' }],
      source: 'dict',
    });
  });

  test('an irregular English form resolves to its lemma with a Lithuanian gloss', async () => {
    setOverrides('alice', { en: 'lt' });

    const body = await lookup('alice', 'went');
    expect(body.entry.word).toBe('went');
    expect(body.entry.senses[0].gloss).toBe('eiti');
    expect(body.entry.lemmaInfo).toEqual({ stem: 'go', label: 'irregular past form of' });
  });

  test('a regular English plural resolves through the suffix rule', async () => {
    setOverrides('alice', { en: 'lt' });

    const body = await lookup('alice', 'cities');
    expect(body.entry.senses[0].gloss).toBe('miestas');
    expect(body.entry.lemmaInfo?.stem).toBe('city');
  });

  test('an inflected form resolves to its lemma in the pair dictionary', async () => {
    setOverrides('alice', { en: 'es' });

    const body = await lookup('alice', 'ran');
    expect(body.entry.word).toBe('ran');
    expect(body.entry.senses[0].gloss).toBe('Correr.');
    expect(body.entry.lemmaInfo).toEqual({ stem: 'run', label: 'past form of' });
  });

  test('a dictionary hit also returns the meaning that the user accepted (#621)', async () => {
    setOverrides('alice', { en: 'es' });
    const accept = await request('alice', '/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        word: 'Water',
        language: 'en',
        senses: [{ partOfSpeech: 'verb', gloss: 'Regar las plantas.' }],
      }),
    });
    expect(accept.status).toBe(200);

    const body = await lookup('alice', 'water');
    expect(body.entry.source).toBe('dict');
    expect(body.entry.senses[0].gloss).toBe('Agua.');
    expect(body.learned).toEqual({
      word: 'water',
      senses: [{ partOfSpeech: 'verb', gloss: 'Regar las plantas.' }],
      source: 'cache',
    });
  });

  test('a dictionary hit has no accepted meaning from another user or for another word', async () => {
    setOverrides('alice', { en: 'es' });
    setOverrides('bob', { en: 'es' });
    await request('bob', '/cache', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        word: 'water',
        language: 'en',
        senses: [{ partOfSpeech: 'noun', gloss: 'El agua de Bob.' }],
      }),
    });

    expect('learned' in (await lookup('alice', 'water'))).toBe(false);
    expect('learned' in (await lookup('bob', 'run'))).toBe(false);
    expect((await lookup('bob', 'water')).learned.senses[0].gloss).toBe('El agua de Bob.');
  });

  test('the pair lookup never reads the English cache', async () => {
    expect((await cacheEnglish('alice', 'zzpaironly', 'English meaning')).status).toBe(200);
    setOverrides('alice', { en: 'es' });

    expect(await lookup('alice', 'zzpaironly')).toEqual({ entry: null });
  });

  test('an English gloss ignores the pair dictionary, as on master', async () => {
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

  test('a pair with no dictionary misses and reads no cache, as on master', async () => {
    expect((await cacheEnglish('alice', 'zzfrench', 'English meaning')).status).toBe(200);
    setOverrides('alice', { en: 'fr' });

    expect(await lookup('alice', 'water')).toEqual({ entry: null });
    expect(await lookup('alice', 'zzfrench')).toEqual({ entry: null });
    expect(db.prepare("SELECT COUNT(*) AS n FROM dailyStats WHERE userId = 'alice'").get()).toEqual(
      { n: 0 },
    );
  });
});
