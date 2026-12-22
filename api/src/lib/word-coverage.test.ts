import '../test-guard';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { db } from '../db';
import { buildSegmentWords } from './html-to-markdown';
import { getLanguageConfig, type LanguageCode } from './languages';
import { collectionCoverage, lessonCoverage, libraryCoverage } from './word-coverage';

const TS = '2026-01-01T00:00:00Z';

function reset() {
  for (const table of ['lessons', 'collections', 'knownWords']) {
    db.prepare(`DELETE FROM ${table}`).run();
  }
}

function seedLesson(id: string, collectionId: string, text: string, userId = 'local') {
  db.prepare(
    "INSERT INTO lessons (id, collectionId, title, textContent, language, createdAt, lastReadAt, userId) VALUES (?, ?, 'L', ?, 'af', ?, ?, ?)",
  ).run(id, collectionId, text, TS, TS, userId);
}

function setWord(word: string, state: string, language = 'af', userId = 'local') {
  db.prepare(
    'INSERT OR REPLACE INTO knownWords (word, state, language, userId) VALUES (?, ?, ?, ?)',
  ).run(word, state, language, userId);
}

describe('word coverage', () => {
  beforeEach(reset);
  afterEach(reset);

  test('counts known and ignored words, and each new word one time', () => {
    setWord('die', 'known');
    setWord('kat', 'ignored');
    setWord('slaap', 'level2');
    const coverage = lessonCoverage('local', 'af', {
      textContent: 'Die kat slaap. Die hond slaap.',
      segmentWords: null,
    });
    expect(coverage).toMatchObject({ wordTokens: 6, knownTokens: 3, knownPercent: 50 });
    expect([...coverage.unknown]).toEqual(['slaap', 'hond']);
  });

  test.each([
    ['ja', '猫が好きです。', '猫'],
    ['zh', '我喜欢学习中文。', '喜欢'],
  ] as [LanguageCode, string, string][])('splits %s text into words', (lang, text, word) => {
    setWord(word, 'known', lang);
    const segmentWords = buildSegmentWords(text, getLanguageConfig(lang));
    const coverage = lessonCoverage('local', lang, { textContent: text, segmentWords });
    expect(coverage.wordTokens).toBeGreaterThan(2);
    expect(coverage.wordTokens).toBeLessThan(text.length);
    expect(coverage.knownTokens).toBe(1);
  });

  test('totals a collection over its lessons and counts a shared new word one time', async () => {
    seedLesson('l1', 'c1', 'kat hond');
    seedLesson('l2', 'c1', 'kat voël');
    seedLesson('l3', 'c2', '');
    setWord('hond', 'known');
    const { collection, lessons } = await collectionCoverage('local', 'af', 'c1');
    expect(collection).toEqual({ wordTokens: 4, knownTokens: 1, knownPercent: 25, newWords: 2 });
    expect(lessons.l1.knownPercent).toBe(50);
    expect(Object.keys(await libraryCoverage('local', 'af'))).toEqual(['c1']);
  });

  test('sees a new word state and a changed text after the first read', async () => {
    seedLesson('l1', 'c1', 'kat hond');
    expect((await libraryCoverage('local', 'af')).c1.knownPercent).toBe(0);
    setWord('kat', 'known');
    expect((await libraryCoverage('local', 'af')).c1.knownPercent).toBe(50);
    db.prepare("UPDATE lessons SET textContent = 'kat'").run();
    expect((await libraryCoverage('local', 'af')).c1.knownPercent).toBe(100);
  });

  test('keeps two accounts with the same ids apart', async () => {
    seedLesson('l1', 'c1', 'kat hond', 'ann');
    seedLesson('l1', 'c1', 'voël', 'ben');
    setWord('kat', 'known', 'af', 'ann');
    expect((await libraryCoverage('ann', 'af')).c1.knownPercent).toBe(50);
    expect((await libraryCoverage('ben', 'af')).c1.knownPercent).toBe(0);
  });
});
