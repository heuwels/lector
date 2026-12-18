import '../test-guard';
import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test';
import fs from 'fs';
import path from 'path';
import { db } from '../db';
import app from './cloze';

// The practice page seeds the sentence bank of the active language, then asks
// for a round of new cards from one band. These tests make the same three
// calls against the bank files that ship. The language specs in e2e/ did this
// in a browser before.
//
// cloze.test.ts replaces each bank with a small fixture, and bun keeps a module
// mock for each later test file. This file can run after that one, so it puts
// the content of each bank file back before it seeds. If a fixture stays in
// place, the `total` assertion fails, because a fixture has two or three rows.

interface BankRow {
  id: number | string;
  collection: string;
}

interface Card {
  language: string;
  collection: string;
  clozeWord: string;
  clozeIndex: number;
  tokens: string[];
  sentence: string;
  translation: string;
  reviewCount: number;
}

// Each language whose old spec ran a cloze round. The Italian spec had no
// cloze test.
const LANGUAGES: string[] = [
  'pl',
  'cs',
  'he',
  'gd',
  'el',
  'eo',
  'nb',
  'fi',
  'tr',
  'sv',
  'uk',
  'hu',
  'id',
  'la',
  'hi',
  'hbo',
];

// The round that each old spec started: 10 cards from the Top 500 band.
const BAND = 'top500';
const ROUND_SIZE = 10;

function readBank(language: string): BankRow[] {
  const file = path.resolve(import.meta.dir, '..', 'lib', `sentence-bank-${language}.json`);
  return JSON.parse(fs.readFileSync(file, 'utf-8')) as BankRow[];
}

for (const language of LANGUAGES) {
  mock.module(`../lib/sentence-bank-${language}.json`, () => ({ default: readBank(language) }));
}

function setActiveLanguage(code: string) {
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
    'targetLanguage',
    JSON.stringify(code),
  );
}

function clear() {
  const marks = LANGUAGES.map(() => '?').join(',');
  db.prepare(`DELETE FROM clozeSentences WHERE language IN (${marks})`).run(...LANGUAGES);
  db.prepare("DELETE FROM settings WHERE key = 'targetLanguage'").run();
}

describe('cloze practice seeds and serves a round from each shipped bank', () => {
  beforeAll(clear);
  afterAll(clear);

  test.each(LANGUAGES)('%s', async (language) => {
    const bank = readBank(language);
    const inBand = bank.filter((row) => row.collection === BAND).length;
    expect(inBand).toBeGreaterThanOrEqual(ROUND_SIZE);

    // The page sends no language with the seed call. The server reads the
    // active language from the settings.
    setActiveLanguage(language);
    const seedResponse = await app.request('/seed', { method: 'POST' });
    expect(seedResponse.status).toBe(200);
    const seed = (await seedResponse.json()) as { seeded: number; total: number };
    expect(seed.total).toBe(bank.length);
    expect(seed.seeded).toBe(bank.length);

    const counts = (await (await app.request(`/counts?language=${language}`)).json()) as Record<
      string,
      { total: number }
    >;
    expect(counts[BAND].total).toBe(inBand);

    const roundResponse = await app.request(
      `/due?collection=${BAND}&limit=${ROUND_SIZE}&mode=new&language=${language}`,
    );
    expect(roundResponse.status).toBe(200);
    const round = (await roundResponse.json()) as Card[];
    expect(round.length).toBe(ROUND_SIZE);
    for (const card of round) {
      expect(card.language).toBe(language);
      expect(card.collection).toBe(BAND);
      expect(card.reviewCount).toBe(0);
      expect(card.sentence.length).toBeGreaterThan(0);
      expect(card.translation.length).toBeGreaterThan(0);
      // The page blanks the token at clozeIndex. That token must be the answer.
      expect(card.tokens[card.clozeIndex]).toBe(card.clozeWord);
    }
  });
});
