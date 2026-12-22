import '../test-guard';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import fs from 'fs';
import path from 'path';
import { lookupWord } from './dictionary-db';

const FIXTURE_DIR = path.resolve('.test-data', 'dict-tl-fixture');
const previousDictDir = process.env.DICT_DIR;
const USER = 'tl-fixture-user';

beforeAll(() => {
  fs.mkdirSync(FIXTURE_DIR, { recursive: true });
  const db = new Database(path.join(FIXTURE_DIR, 'dictionary-tl.db'));
  db.exec(`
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
  const entry = db.prepare('INSERT INTO entries (word, rank) VALUES (?, ?)');
  const sense = db.prepare('INSERT INTO senses (word, pos, gloss) VALUES (?, ?, ?)');

  const words: Array<[string, string, string]> = [
    ['maganda', 'adj', 'beautiful'],
    ['bagon', 'noun', 'railroad car'],
    ['bago', 'adj', 'new'],
    ['makita', 'verb', 'to see'],
    ['bata', 'noun', 'child'],
  ];
  for (const [word, pos, gloss] of words) {
    entry.run(word, 10);
    sense.run(word, pos, gloss);
  }
  const form = db.prepare('INSERT INTO inflections (inflected_form, lemma, type) VALUES (?, ?, ?)');
  form.run('bagong', 'bago', 'linker');
  form.run('nakita', 'makita', 'error-unrecognized-form,completive');
  db.close();
  process.env.DICT_DIR = FIXTURE_DIR;
});

afterAll(() => {
  if (previousDictDir === undefined) delete process.env.DICT_DIR;
  else process.env.DICT_DIR = previousDictDir;
});

describe('Tagalog lookup', () => {
  test('removes the linker', () => {
    const hit = lookupWord(USER, 'magandang', 'tl');
    expect(hit?.lemmaInfo).toEqual({ stem: 'maganda', label: 'linker form of' });
  });

  test('a form row wins over the peel, so bagong is not bagon', () => {
    expect(lookupWord(USER, 'bagong', 'tl')?.lemmaInfo?.stem).toBe('bago');
  });

  test('finds the plain key of a word that has a stress mark', () => {
    expect(lookupWord(USER, 'batà', 'tl')?.senses[0]?.gloss).toBe('child');
  });

  test('the label omits a tag that is not a description', () => {
    expect(lookupWord(USER, 'nakita', 'tl')?.lemmaInfo?.label).toBe('completive form of');
  });
});
