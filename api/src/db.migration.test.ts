import './test-guard';
import { describe, test, expect, beforeEach } from 'bun:test';
import { Database } from 'bun:sqlite';
import path from 'path';
import fs from 'fs';
import {
  migrateAcceptedCacheGlossKey,
  migrateAcceptedCacheUserKey,
  migrateCompositeTenantKeys,
  migrateJournalColumns,
} from './db';

// #279 — the composite (userId, id) rebuild, exercised against a synthetic
// PRE-migration database (not the singleton `db`, which is already migrated).
// The old shape is reproduced faithfully: `id TEXT PRIMARY KEY`, the legacy
// FK declarations, and `language`/`userId` appended LAST (the ALTER order on
// a real aged DB) — so the explicit column-list copy is proven against a
// column order that differs from the rebuilt tables'.

const DB_FILE = path.join(process.env.DATA_DIR!, 'composite-pk-migration.db');

const TS = '2026-01-01T00:00:00Z';

const TABLES = [
  'collection_groups',
  'collections',
  'lessons',
  'vocab',
  'clozeSentences',
  'chat_messages',
  'journal_entries',
];

function createOldSchema(db: Database, { playbackColumn = true } = {}) {
  db.exec(`
    CREATE TABLE collection_groups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      sortOrder INTEGER NOT NULL DEFAULT 0,
      createdAt TEXT NOT NULL,
      userId TEXT NOT NULL DEFAULT 'local'
    );

    CREATE TABLE collections (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      author TEXT NOT NULL DEFAULT 'Unknown',
      coverUrl TEXT,
      sortOrder INTEGER NOT NULL DEFAULT 0,
      createdAt TEXT NOT NULL,
      lastReadAt TEXT NOT NULL,
      groupId TEXT REFERENCES collection_groups(id) ON DELETE SET NULL,
      language TEXT NOT NULL DEFAULT 'af',
      userId TEXT NOT NULL DEFAULT 'local'
    );

    CREATE TABLE lessons (
      id TEXT PRIMARY KEY,
      collectionId TEXT,
      title TEXT NOT NULL,
      sortOrder INTEGER NOT NULL DEFAULT 0,
      textContent TEXT NOT NULL DEFAULT '',
      progress_scrollPosition INTEGER DEFAULT 0,
      progress_percentComplete REAL DEFAULT 0,
      ${playbackColumn ? 'progress_playbackPosition REAL,' : ''}
      wordCount INTEGER DEFAULT 0,
      createdAt TEXT NOT NULL,
      lastReadAt TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'af',
      userId TEXT NOT NULL DEFAULT 'local',
      -- #334 transcript columns: on a real aged DB these are ALTERed on before
      -- migrateCompositeTenantKeys runs, so the rebuild's column-list copy can
      -- read them. Present here to prove that copy.
      sourceType TEXT,
      sourceMeta TEXT,
      segments TEXT,
      -- #289 4.2 segmentation vocabulary, ALTERed on in the same pre-rebuild
      -- block as the three above, for the same reason.
      segmentWords TEXT,
      FOREIGN KEY (collectionId) REFERENCES collections(id) ON DELETE CASCADE
    );
    CREATE INDEX idx_lessons_collectionId ON lessons(collectionId);
    CREATE INDEX idx_lessons_sortOrder ON lessons(collectionId, sortOrder);

    CREATE TABLE vocab (
      id TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('word', 'phrase')),
      sentence TEXT NOT NULL,
      translation TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('new', 'level1', 'level2', 'level3', 'level4', 'known', 'ignored')),
      stateUpdatedAt TEXT NOT NULL,
      reviewCount INTEGER DEFAULT 0,
      bookId TEXT,
      chapter INTEGER,
      createdAt TEXT NOT NULL,
      pushedToAnki INTEGER DEFAULT 0,
      ankiNoteId INTEGER,
      language TEXT NOT NULL DEFAULT 'af',
      userId TEXT NOT NULL DEFAULT 'local'
    );
    CREATE INDEX idx_vocab_text ON vocab(text);
    CREATE INDEX idx_vocab_state ON vocab(state);
    CREATE INDEX idx_vocab_bookId ON vocab(bookId);

    CREATE TABLE clozeSentences (
      id TEXT PRIMARY KEY,
      sentence TEXT NOT NULL,
      clozeWord TEXT NOT NULL,
      clozeIndex INTEGER NOT NULL,
      translation TEXT NOT NULL,
      source TEXT NOT NULL CHECK (source IN ('tatoeba', 'mined')),
      collection TEXT NOT NULL CHECK (collection IN ('top500', 'top1000', 'top2000', 'mined', 'random')),
      wordRank INTEGER,
      tatoebaSentenceId INTEGER,
      vocabEntryId TEXT,
      masteryLevel INTEGER DEFAULT 0 CHECK (masteryLevel IN (0, 25, 50, 75, 100)),
      nextReview TEXT NOT NULL,
      reviewCount INTEGER DEFAULT 0,
      lastReviewed TEXT,
      timesCorrect INTEGER DEFAULT 0,
      timesIncorrect INTEGER DEFAULT 0,
      blacklisted INTEGER DEFAULT 0,
      language TEXT NOT NULL DEFAULT 'af',
      userId TEXT NOT NULL DEFAULT 'local',
      FOREIGN KEY (vocabEntryId) REFERENCES vocab(id) ON DELETE SET NULL
    );
    CREATE INDEX idx_cloze_collection ON clozeSentences(collection);
    CREATE INDEX idx_cloze_nextReview ON clozeSentences(nextReview);
    CREATE INDEX idx_cloze_clozeWord ON clozeSentences(clozeWord);
    CREATE INDEX idx_cloze_masteryLevel ON clozeSentences(masteryLevel);

    CREATE TABLE chat_messages (
      id TEXT PRIMARY KEY,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      provider TEXT,
      responseId TEXT,
      createdAt TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'af',
      userId TEXT NOT NULL DEFAULT 'local'
    );
    CREATE INDEX idx_chat_messages_createdAt ON chat_messages(createdAt);

    -- The shape before #616: no title, revision or critique.
    CREATE TABLE journal_entries (
      id TEXT PRIMARY KEY,
      body TEXT NOT NULL DEFAULT '',
      correctedBody TEXT,
      corrections TEXT,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted')),
      wordCount INTEGER DEFAULT 0,
      entryDate TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'af',
      userId TEXT NOT NULL DEFAULT 'local',
      UNIQUE(entryDate)
    );
    CREATE INDEX idx_journal_status ON journal_entries(status);
  `);
}

function seed(db: Database) {
  db.exec(`
    INSERT INTO collection_groups (id, name, sortOrder, createdAt, userId)
      VALUES ('g1', 'Klassieke', 2, '${TS}', 'local'),
             ('g2', 'Ander', 0, '${TS}', 'other-user');

    INSERT INTO collections (id, title, author, coverUrl, sortOrder, createdAt, lastReadAt, groupId, language, userId)
      VALUES ('col1', 'Die Boek', 'Skrywer', NULL, 3, '${TS}', '${TS}', 'g1', 'af', 'local'),
             ('col2', 'Das Buch', 'Autor', 'http://x/c.png', 0, '${TS}', '${TS}', NULL, 'de', 'other-user');

    INSERT INTO lessons (id, collectionId, title, sortOrder, textContent, progress_scrollPosition, progress_percentComplete, wordCount, createdAt, lastReadAt, language, userId)
      VALUES ('les1', 'col1', 'Hoofstuk Een', 1, 'Die kat sit.', 120, 45.5, 3, '${TS}', '${TS}', 'af', 'local'),
             ('les2', 'col2', 'Kapitel Eins', 0, 'Die Katze sitzt.', 0, 0, 3, '${TS}', '${TS}', 'de', 'other-user');

    INSERT INTO vocab (id, text, type, sentence, translation, state, stateUpdatedAt, reviewCount, bookId, chapter, createdAt, pushedToAnki, ankiNoteId, language, userId)
      VALUES ('v1', 'kat', 'word', 'Die kat sit.', 'cat', 'level2', '${TS}', 4, 'col1', 2, '${TS}', 1, 987, 'af', 'local'),
             ('v2', 'Katze', 'word', 'Die Katze sitzt.', 'cat', 'new', '${TS}', 0, NULL, NULL, '${TS}', 0, NULL, 'de', 'other-user');

    INSERT INTO clozeSentences (id, sentence, clozeWord, clozeIndex, translation, source, collection, wordRank, tatoebaSentenceId, vocabEntryId, masteryLevel, nextReview, reviewCount, lastReviewed, timesCorrect, timesIncorrect, blacklisted, language, userId)
      VALUES ('c1', 'Die ___ sit.', 'kat', 1, 'The cat sits.', 'mined', 'mined', 12, NULL, 'v1', 50, '${TS}', 7, '${TS}', 6, 1, 0, 'af', 'local'),
             ('c2', 'Die ___ sitzt.', 'Katze', 1, 'The cat sits.', 'tatoeba', 'top500', 8, 4242, NULL, 0, '${TS}', 0, NULL, 0, 0, 1, 'de', 'other-user');

    INSERT INTO chat_messages (id, role, content, provider, responseId, createdAt, language, userId)
      VALUES ('m1', 'user', 'Verduidelik', 'anthropic', 'resp_1', '${TS}', 'af', 'local'),
             ('m2', 'assistant', 'Antwort', NULL, NULL, '${TS}', 'de', 'other-user');

    INSERT INTO journal_entries (id, body, correctedBody, corrections, status, wordCount, entryDate, createdAt, updatedAt, language, userId)
      VALUES ('j1', 'my dagboek', 'my dagboek.', '[]', 'submitted', 2, '2026-01-01', '${TS}', '${TS}', 'af', 'local'),
             ('j2', 'mein Tagebuch', NULL, NULL, 'draft', 2, '2026-01-02', '${TS}', '${TS}', 'de', 'other-user');
  `);
}

function pkOf(db: Database, table: string): string[] {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string; pk: number }[];
  return cols
    .filter((c) => c.pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map((c) => c.name);
}

function dumpAll(db: Database): Record<string, unknown[]> {
  const dump: Record<string, unknown[]> = {};
  for (const t of TABLES) {
    dump[t] = db.prepare(`SELECT * FROM ${t} ORDER BY userId, id`).all();
  }
  return dump;
}

let db: Database;

beforeEach(() => {
  // This file can run before anything touches the singleton db (which is what
  // normally mkdirs DATA_DIR), so create the isolated dir ourselves.
  fs.mkdirSync(process.env.DATA_DIR!, { recursive: true });
  fs.rmSync(DB_FILE, { force: true });
  db = new Database(DB_FILE);
  createOldSchema(db);
  seed(db);
});

describe('migrateCompositeTenantKeys (#279)', () => {
  test('rebuilds every synthetic-id tenant table onto PRIMARY KEY (userId, id)', () => {
    for (const t of TABLES) expect(pkOf(db, t), `${t} pre-migration`).toEqual(['id']);

    migrateCompositeTenantKeys(db);

    for (const t of TABLES) expect(pkOf(db, t), `${t} post-migration`).toEqual(['userId', 'id']);
  });

  test('preserves every row and every column value across the rebuild', () => {
    // The dump is column-name keyed, so it survives the (deliberate) column
    // reorder; deep-equality proves no value was lost, nulled, or defaulted.
    const before = dumpAll(db);
    migrateCompositeTenantKeys(db);
    const after = dumpAll(db);

    // The rebuild adds the #616 journal columns as NULL and changes nothing else.
    after.journal_entries = (after.journal_entries as Record<string, unknown>[]).map((row) => {
      const { title, revision, critique, ...rest } = row;
      expect([title, revision, critique]).toEqual([null, null, null]);
      return rest;
    });
    expect(after).toEqual(before);
    // Spot-check the fullest row end-to-end anyway (belt and braces).
    const v1 = db.prepare("SELECT * FROM vocab WHERE id = 'v1'").get() as Record<string, unknown>;
    expect(v1).toMatchObject({
      userId: 'local',
      id: 'v1',
      text: 'kat',
      type: 'word',
      sentence: 'Die kat sit.',
      translation: 'cat',
      state: 'level2',
      stateUpdatedAt: TS,
      reviewCount: 4,
      bookId: 'col1',
      chapter: 2,
      language: 'af',
      createdAt: TS,
      pushedToAnki: 1,
      ankiNoteId: 987,
    });
  });

  test('recreates the legacy per-table indexes the rebuild drops', () => {
    migrateCompositeTenantKeys(db);
    const indexes = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'")
        .all() as { name: string }[]
    ).map((r) => r.name);
    for (const expected of [
      'idx_lessons_collectionId',
      'idx_lessons_sortOrder',
      'idx_vocab_text',
      'idx_vocab_state',
      'idx_vocab_bookId',
      'idx_cloze_collection',
      'idx_cloze_nextReview',
      'idx_cloze_clozeWord',
      'idx_cloze_masteryLevel',
      'idx_chat_messages_createdAt',
      'idx_journal_status',
    ]) {
      expect(indexes, `${expected} must be recreated`).toContain(expected);
    }
  });

  test('is idempotent — a second run leaves schema and data untouched', () => {
    migrateCompositeTenantKeys(db);
    const first = dumpAll(db);
    const firstSchemas = TABLES.map(
      (t) =>
        (
          db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name = ?").get(t) as {
            sql: string;
          }
        ).sql,
    );

    migrateCompositeTenantKeys(db);

    expect(dumpAll(db)).toEqual(first);
    const secondSchemas = TABLES.map(
      (t) =>
        (
          db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name = ?").get(t) as {
            sql: string;
          }
        ).sql,
    );
    expect(secondSchemas).toEqual(firstSchemas);
  });

  test('kills the overwrite class at the schema level: INSERT OR REPLACE with a foreign id cannot clobber', () => {
    migrateCompositeTenantKeys(db);

    // The exact attack #220 patched around: an unguarded INSERT OR REPLACE
    // carrying another tenant's row id. Post-#279 it must land as the
    // writer's own row, with the victim's row byte-identical.
    db.prepare(
      `INSERT OR REPLACE INTO vocab (id, text, type, sentence, translation, state, stateUpdatedAt, createdAt, language, userId)
       VALUES ('v2', 'hijack', 'word', 'x', 'x', 'new', ?, ?, 'de', 'local')`,
    ).run(TS, TS);

    const victim = db
      .prepare("SELECT text, translation FROM vocab WHERE id = 'v2' AND userId = 'other-user'")
      .get() as { text: string };
    expect(victim.text).toBe('Katze');
    const attacker = db
      .prepare("SELECT text FROM vocab WHERE id = 'v2' AND userId = 'local'")
      .get() as { text: string };
    expect(attacker.text).toBe('hijack');

    // Same-tenant REPLACE still works as an upsert (the legitimate use).
    db.prepare(
      `INSERT OR REPLACE INTO vocab (id, text, type, sentence, translation, state, stateUpdatedAt, createdAt, language, userId)
       VALUES ('v2', 'hijack2', 'word', 'x', 'x', 'new', ?, ?, 'de', 'local')`,
    ).run(TS, TS);
    const rows = db.prepare("SELECT COUNT(*) AS n FROM vocab WHERE id = 'v2'").get() as {
      n: number;
    };
    expect(rows.n).toBe(2); // still one per tenant
  });

  test('drops the journal UNIQUE(entryDate) leftover if the legacy index-drop migration never ran', () => {
    // The synthetic old schema carries the ancient UNIQUE(entryDate) table
    // constraint; the rebuild must not carry it forward (multiple entries per
    // day are allowed since the idx_journal_entryDate fix).
    migrateCompositeTenantKeys(db);
    db.prepare(
      `INSERT INTO journal_entries (id, body, status, wordCount, entryDate, createdAt, updatedAt, language, userId)
       VALUES ('j3', 'tweede inskrywing', 'draft', 2, '2026-01-01', ?, ?, 'af', 'local')`,
    ).run(TS, TS);
    const n = (
      db
        .prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE entryDate = '2026-01-01'")
        .get() as { n: number }
    ).n;
    expect(n).toBe(2);
  });
});

// The ALTER for a new lesson column must run before the composite-PK rebuild:
// the rebuild copies every column by name, so a column added after it is a
// missing-column error on the boot of an aged database.
describe('getDb migration order', () => {
  test('boots a pre-playback-column database and keeps its lessons', () => {
    const dir = path.join(process.env.DATA_DIR!, 'legacy-playback-boot');
    const file = path.join(dir, 'lector.db');
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });

    const legacy = new Database(file);
    createOldSchema(legacy, { playbackColumn: false });
    seed(legacy);
    legacy.close();

    const result = Bun.spawnSync({
      cmd: [
        process.execPath,
        '-e',
        "import { getDatabaseInstance } from './src/db.ts'; getDatabaseInstance().close();",
      ],
      cwd: path.resolve(import.meta.dir, '..'),
      env: { ...process.env, DATA_DIR: dir },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    expect(result.exitCode, new TextDecoder().decode(result.stderr)).toBe(0);

    const migrated = new Database(file);
    expect(pkOf(migrated, 'lessons')).toEqual(['userId', 'id']);
    const columns = (
      migrated.prepare('PRAGMA table_info(lessons)').all() as { name: string }[]
    ).map((c) => c.name);
    expect(columns).toContain('progress_playbackPosition');
    const rows = migrated
      .prepare('SELECT id, progress_scrollPosition FROM lessons ORDER BY id')
      .all() as { id: string; progress_scrollPosition: number }[];
    expect(rows).toEqual([
      { id: 'les1', progress_scrollPosition: 120 },
      { id: 'les2', progress_scrollPosition: 0 },
    ]);
    migrated.close();
  });
});

describe('migrateAcceptedCacheUserKey', () => {
  test('boots and migrates a pre-tenant cache database before creating userId indexes', () => {
    const legacyDataDir = path.join(process.env.DATA_DIR!, 'legacy-cache-boot');
    const legacyDbFile = path.join(legacyDataDir, 'lector.db');
    fs.rmSync(legacyDataDir, { recursive: true, force: true });
    fs.mkdirSync(legacyDataDir, { recursive: true });

    const legacyDb = new Database(legacyDbFile);
    legacyDb.exec(`
      CREATE TABLE cached_entries (
        word TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'af',
        ipa TEXT,
        etymology TEXT,
        sourceSentence TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        PRIMARY KEY (word, language)
      );
      CREATE TABLE cached_senses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        word TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'af',
        pos TEXT,
        gloss TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE cached_related_forms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        word TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'af',
        related_word TEXT NOT NULL,
        relation TEXT NOT NULL
      );
      INSERT INTO cached_entries
        (word, language, createdAt, updatedAt)
        VALUES ('skaars', 'af', '${TS}', '${TS}');
    `);
    legacyDb.close();

    const result = Bun.spawnSync({
      cmd: [
        process.execPath,
        '-e',
        "import { getDatabaseInstance } from './src/db.ts'; getDatabaseInstance().close();",
      ],
      cwd: path.resolve(import.meta.dir, '..'),
      env: { ...process.env, DATA_DIR: legacyDataDir },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const stderr = new TextDecoder().decode(result.stderr);
    expect(result.exitCode, stderr).toBe(0);

    const migratedDb = new Database(legacyDbFile);
    expect(pkOf(migratedDb, 'cached_entries')).toEqual([
      'userId',
      'word',
      'language',
      'glossLanguage',
    ]);
    expect(
      migratedDb.prepare("SELECT userId FROM cached_entries WHERE word = 'skaars'").get(),
    ).toEqual({ userId: 'local' });
    const indexes = (
      migratedDb
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_cached_%'")
        .all() as { name: string }[]
    ).map((row) => row.name);
    // The gloss key rebuild (#584) drops the tables of the user key and their indexes.
    expect(indexes.sort()).toEqual([
      'idx_cached_entries_user_gloss',
      'idx_cached_related_user_gloss',
      'idx_cached_senses_user_gloss',
    ]);
    migratedDb.close();
  });

  test('moves legacy compound cache rows to local and permits one row per tenant', () => {
    const cacheDb = new Database(':memory:');
    cacheDb.exec(`
      CREATE TABLE cached_entries (
        word TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'af',
        ipa TEXT,
        etymology TEXT,
        sourceSentence TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        PRIMARY KEY (word, language)
      );
      CREATE TABLE cached_senses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        word TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'af',
        pos TEXT,
        gloss TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE cached_related_forms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        word TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'af',
        related_word TEXT NOT NULL,
        relation TEXT NOT NULL
      );
      INSERT INTO cached_entries
        (word, language, ipa, etymology, sourceSentence, createdAt, updatedAt)
        VALUES ('skaars', 'af', '/skɑːrs/', 'origin', 'private source', '${TS}', '${TS}');
      INSERT INTO cached_senses (id, word, language, pos, gloss, sort_order)
        VALUES (7, 'skaars', 'af', 'adjective', 'scarce', 0);
      INSERT INTO cached_related_forms (id, word, language, related_word, relation)
        VALUES (9, 'skaars', 'af', 'skaarste', 'superlative');
    `);

    migrateAcceptedCacheUserKey(cacheDb);

    expect(pkOf(cacheDb, 'cached_entries')).toEqual(['userId', 'word', 'language']);
    expect(
      cacheDb
        .prepare('SELECT userId, sourceSentence FROM cached_entries WHERE word = ?')
        .get('skaars'),
    ).toEqual({ userId: 'local', sourceSentence: 'private source' });
    expect(
      cacheDb.prepare('SELECT id, userId, gloss FROM cached_senses WHERE word = ?').get('skaars'),
    ).toEqual({ id: 7, userId: 'local', gloss: 'scarce' });
    expect(
      cacheDb
        .prepare('SELECT id, userId, related_word FROM cached_related_forms WHERE word = ?')
        .get('skaars'),
    ).toEqual({ id: 9, userId: 'local', related_word: 'skaarste' });

    cacheDb
      .prepare(
        `INSERT INTO cached_entries
          (userId, word, language, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)`,
      )
      .run('alice', 'skaars', 'af', TS, TS);
    expect(
      (
        cacheDb
          .prepare('SELECT COUNT(*) AS n FROM cached_entries WHERE word = ? AND language = ?')
          .get('skaars', 'af') as { n: number }
      ).n,
    ).toBe(2);

    const before = cacheDb.prepare('SELECT * FROM cached_entries ORDER BY userId').all();
    migrateAcceptedCacheUserKey(cacheDb);
    expect(cacheDb.prepare('SELECT * FROM cached_entries ORDER BY userId').all()).toEqual(before);
  });
});

describe('migrateJournalColumns (#616)', () => {
  const journalCols = () =>
    (db.prepare('PRAGMA table_info(journal_entries)').all() as { name: string }[]).map(
      (c) => c.name,
    );
  const journalRows = () =>
    db.prepare('SELECT id, body, correctedBody, corrections, status FROM journal_entries').all();

  test('adds title, revision and critique to a pre-#616 table and keeps every row', () => {
    expect(journalCols()).not.toContain('title');
    const before = journalRows();
    expect(before.length).toBeGreaterThan(0);

    migrateJournalColumns(db);

    expect(journalCols()).toEqual(expect.arrayContaining(['title', 'revision', 'critique']));
    expect(journalRows()).toEqual(before);
    const extras = db.prepare('SELECT title, revision, critique FROM journal_entries').all();
    for (const row of extras) expect(row).toEqual({ title: null, revision: null, critique: null });
  });

  test('finishes the set after a crash between two ALTERs, and a rerun is a no-op', () => {
    db.exec('ALTER TABLE journal_entries ADD COLUMN revision TEXT');
    migrateJournalColumns(db);
    const once = journalCols();
    migrateJournalColumns(db);
    expect(journalCols()).toEqual(once);
    expect(once.filter((c) => ['title', 'revision', 'critique'].includes(c)).sort()).toEqual([
      'critique',
      'revision',
      'title',
    ]);
  });

  test('a database with no journal table is left alone', () => {
    db.exec('DROP TABLE journal_entries');
    expect(() => migrateJournalColumns(db)).not.toThrow();
    expect(journalCols()).toEqual([]);
  });
});

describe('migrateAcceptedCacheGlossKey', () => {
  test('rebuilds cache tables onto a 4-column PK, preserves row counts, and stamps en', () => {
    const cacheDb = new Database(':memory:');
    cacheDb.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE cached_entries (
        userId TEXT NOT NULL DEFAULT 'local',
        word TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'af',
        ipa TEXT,
        etymology TEXT,
        sourceSentence TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        PRIMARY KEY (userId, word, language)
      );
      CREATE TABLE cached_senses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        userId TEXT NOT NULL DEFAULT 'local',
        word TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'af',
        pos TEXT,
        gloss TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (userId, word, language)
          REFERENCES cached_entries(userId, word, language) ON DELETE CASCADE
      );
      CREATE TABLE cached_related_forms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        userId TEXT NOT NULL DEFAULT 'local',
        word TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'af',
        related_word TEXT NOT NULL,
        relation TEXT NOT NULL,
        FOREIGN KEY (userId, word, language)
          REFERENCES cached_entries(userId, word, language) ON DELETE CASCADE
      );
      INSERT INTO cached_entries
        (userId, word, language, ipa, etymology, sourceSentence, createdAt, updatedAt)
        VALUES
          ('local', 'hund', 'de', '/hʊnt/', 'Old High German', 'Der Hund schläft.', '${TS}', '${TS}'),
          ('alice', 'skaars', 'af', '/skɑːrs/', 'origin', 'Dit is skaars.', '${TS}', '${TS}');
      INSERT INTO cached_senses (id, userId, word, language, pos, gloss, sort_order)
        VALUES
          (1, 'local', 'hund', 'de', 'noun', 'dog', 0),
          (2, 'alice', 'skaars', 'af', 'adjective', 'scarce', 0);
      INSERT INTO cached_related_forms (id, userId, word, language, related_word, relation)
        VALUES (1, 'local', 'hund', 'de', 'Hunde', 'plural');
    `);

    migrateAcceptedCacheGlossKey(cacheDb);

    expect(pkOf(cacheDb, 'cached_entries')).toEqual([
      'userId',
      'word',
      'language',
      'glossLanguage',
    ]);
    expect(
      (cacheDb.prepare('SELECT COUNT(*) AS n FROM cached_entries').get() as { n: number }).n,
    ).toBe(2);
    expect(
      (cacheDb.prepare('SELECT COUNT(*) AS n FROM cached_senses').get() as { n: number }).n,
    ).toBe(2);
    expect(
      (cacheDb.prepare('SELECT COUNT(*) AS n FROM cached_related_forms').get() as { n: number }).n,
    ).toBe(1);

    const entryGlossLangs = cacheDb
      .prepare('SELECT DISTINCT glossLanguage FROM cached_entries')
      .all() as Array<{ glossLanguage: string }>;
    expect(entryGlossLangs).toEqual([{ glossLanguage: 'en' }]);

    const senseGlossLangs = cacheDb
      .prepare('SELECT DISTINCT glossLanguage FROM cached_senses')
      .all() as Array<{ glossLanguage: string }>;
    expect(senseGlossLangs).toEqual([{ glossLanguage: 'en' }]);

    const relatedGlossLangs = cacheDb
      .prepare('SELECT DISTINCT glossLanguage FROM cached_related_forms')
      .all() as Array<{ glossLanguage: string }>;
    expect(relatedGlossLangs).toEqual([{ glossLanguage: 'en' }]);

    cacheDb
      .prepare(
        `INSERT INTO cached_entries
          (userId, word, language, glossLanguage, createdAt, updatedAt)
          VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run('local', 'hund', 'de', 'es', TS, TS);
    expect(
      (
        cacheDb
          .prepare(
            "SELECT COUNT(*) AS n FROM cached_entries WHERE userId = 'local' AND word = 'hund' AND language = 'de'",
          )
          .get() as { n: number }
      ).n,
    ).toBe(2);

    const before = cacheDb
      .prepare('SELECT * FROM cached_entries ORDER BY userId, word, glossLanguage')
      .all();
    migrateAcceptedCacheGlossKey(cacheDb);
    expect(
      cacheDb.prepare('SELECT * FROM cached_entries ORDER BY userId, word, glossLanguage').all(),
    ).toEqual(before);
  });

  // The first attempt at #584 passed a test with one start. On the second start, the older
  // compound-key migration did not know the new key, built the tables again with the key
  // (word, language), and removed userId. This test starts the real server code two times,
  // with the same word in the cache of two users.
  test('two starts of the server keep the rows of two users with the same word', () => {
    const dataDir = path.join(process.env.DATA_DIR!, 'gloss-key-two-starts');
    const dbFile = path.join(dataDir, 'lector.db');
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.mkdirSync(dataDir, { recursive: true });

    const seed = new Database(dbFile);
    seed.exec(`
      CREATE TABLE cached_entries (
        userId TEXT NOT NULL DEFAULT 'local',
        word TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'af',
        ipa TEXT,
        etymology TEXT,
        sourceSentence TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        PRIMARY KEY (userId, word, language)
      );
      CREATE TABLE cached_senses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        userId TEXT NOT NULL DEFAULT 'local',
        word TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'af',
        pos TEXT,
        gloss TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (userId, word, language)
          REFERENCES cached_entries(userId, word, language) ON DELETE CASCADE
      );
      CREATE TABLE cached_related_forms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        userId TEXT NOT NULL DEFAULT 'local',
        word TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'af',
        related_word TEXT NOT NULL,
        relation TEXT NOT NULL,
        FOREIGN KEY (userId, word, language)
          REFERENCES cached_entries(userId, word, language) ON DELETE CASCADE
      );
      CREATE INDEX idx_cached_entries_user_language ON cached_entries(userId, language);
      CREATE INDEX idx_cached_senses_user_word ON cached_senses(userId, word, language);
      CREATE INDEX idx_cached_related_user_word ON cached_related_forms(userId, word, language);
      INSERT INTO cached_entries
        (userId, word, language, ipa, etymology, sourceSentence, createdAt, updatedAt)
        VALUES
          ('alice', 'hund', 'de', '/hʊnt/', 'Old High German', 'Alice sentence', '${TS}', '${TS}'),
          ('bob', 'hund', 'de', NULL, NULL, 'Bob sentence', '${TS}', '${TS}'),
          ('bob', 'hund', 'nl', NULL, NULL, NULL, '${TS}', '${TS}');
      INSERT INTO cached_senses (id, userId, word, language, pos, gloss, sort_order)
        VALUES
          (1, 'alice', 'hund', 'de', 'noun', 'dog of Alice', 0),
          (2, 'alice', 'hund', 'de', 'noun', 'hound', 1),
          (3, 'bob', 'hund', 'de', 'noun', 'dog of Bob', 0),
          (4, 'bob', 'hund', 'nl', NULL, 'Dutch row of Bob', 0);
      INSERT INTO cached_related_forms (id, userId, word, language, related_word, relation)
        VALUES
          (1, 'alice', 'hund', 'de', 'Hunde', 'plural'),
          (2, 'bob', 'hund', 'de', 'Hündin', 'feminine');
    `);
    seed.close();

    const start = () => {
      const result = Bun.spawnSync({
        cmd: [
          process.execPath,
          '-e',
          "import { getDatabaseInstance } from './src/db.ts'; getDatabaseInstance().close();",
        ],
        cwd: path.resolve(import.meta.dir, '..'),
        env: { ...process.env, DATA_DIR: dataDir },
        stdout: 'pipe',
        stderr: 'pipe',
      });
      expect(result.exitCode, new TextDecoder().decode(result.stderr)).toBe(0);
    };
    const snapshot = () => {
      const opened = new Database(dbFile);
      const state = {
        pk: pkOf(opened, 'cached_entries'),
        entries: opened
          .prepare(
            `SELECT userId, word, language, glossLanguage, ipa, etymology, sourceSentence
             FROM cached_entries ORDER BY userId, language, glossLanguage`,
          )
          .all(),
        senses: opened
          .prepare(
            'SELECT id, userId, word, language, glossLanguage, pos, gloss, sort_order FROM cached_senses ORDER BY id',
          )
          .all(),
        related: opened
          .prepare(
            'SELECT id, userId, word, language, glossLanguage, related_word, relation FROM cached_related_forms ORDER BY id',
          )
          .all(),
      };
      opened.close();
      return state;
    };

    start();
    const first = snapshot();
    expect(first.pk).toEqual(['userId', 'word', 'language', 'glossLanguage']);
    expect(first.entries).toEqual([
      {
        userId: 'alice',
        word: 'hund',
        language: 'de',
        glossLanguage: 'en',
        ipa: '/hʊnt/',
        etymology: 'Old High German',
        sourceSentence: 'Alice sentence',
      },
      {
        userId: 'bob',
        word: 'hund',
        language: 'de',
        glossLanguage: 'en',
        ipa: null,
        etymology: null,
        sourceSentence: 'Bob sentence',
      },
      {
        userId: 'bob',
        word: 'hund',
        language: 'nl',
        glossLanguage: 'en',
        ipa: null,
        etymology: null,
        sourceSentence: null,
      },
    ]);
    expect(first.senses).toHaveLength(4);
    expect(first.related).toHaveLength(2);
    for (const row of [...first.senses, ...first.related]) {
      expect(row).toMatchObject({ glossLanguage: 'en' });
    }
    expect(first.senses.map((row) => (row as { gloss: string }).gloss)).toEqual([
      'dog of Alice',
      'hound',
      'dog of Bob',
      'Dutch row of Bob',
    ]);

    // Between the starts, Alice accepts a Spanish meaning for the same word.
    const between = new Database(dbFile);
    between.exec(`
      INSERT INTO cached_entries (userId, word, language, glossLanguage, createdAt, updatedAt)
        VALUES ('alice', 'hund', 'de', 'es', '${TS}', '${TS}');
      INSERT INTO cached_senses (userId, word, language, glossLanguage, pos, gloss, sort_order)
        VALUES ('alice', 'hund', 'de', 'es', 'noun', 'perro', 0);
    `);
    between.close();
    const beforeSecond = snapshot();
    expect(beforeSecond.entries).toHaveLength(4);

    start();
    expect(snapshot()).toEqual(beforeSecond);
    start();
    expect(snapshot()).toEqual(beforeSecond);
  });
});
