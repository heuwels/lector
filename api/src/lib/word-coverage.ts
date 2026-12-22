import { db } from '../db';
import { readKnownWordStates } from './known-words';
import { lessonReadingWords } from '../routes/lessons';
import { foldWord, getLanguageConfig, type LanguageCode } from './languages';

export interface WordCoverage {
  wordTokens: number;
  knownTokens: number;
  knownPercent: number;
  /** Distinct words that are neither known nor ignored. */
  newWords: number;
}

type LessonText = { textContent: string; segmentWords: string | null };
type WordCounts = Map<string, number>;

export function countLessonWords(lang: LanguageCode, lesson: LessonText): WordCounts {
  const pack = getLanguageConfig(lang);
  const counts: WordCounts = new Map();
  for (const word of lessonReadingWords(lesson, pack)) {
    const key = foldWord(word, pack);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function measureCoverage(
  counts: Iterable<WordCounts>,
  isKnown: (word: string) => boolean,
): WordCoverage & { unknown: Set<string> } {
  let wordTokens = 0;
  let knownTokens = 0;
  const unknown = new Set<string>();
  for (const lesson of counts) {
    for (const [word, count] of lesson) {
      wordTokens += count;
      if (isKnown(word)) knownTokens += count;
      else unknown.add(word);
    }
  }
  const knownPercent = wordTokens === 0 ? 0 : Math.round((knownTokens / wordTokens) * 1000) / 10;
  return { wordTokens, knownTokens, knownPercent, newWords: unknown.size, unknown };
}

/** Coverage of one text, with the words that the learner does not know. */
export function lessonCoverage(userId: string, lang: LanguageCode, lesson: LessonText) {
  const counts = countLessonWords(lang, lesson);
  const states = readKnownWordStates(userId, lang, counts.keys());
  return measureCoverage([counts], (word) => {
    const state = states.get(word);
    return state === 'known' || state === 'ignored';
  });
}

const MAX_CACHED_WORDS = 1_000_000;
const countCache = new Map<string, { textHash: string; counts: WordCounts }>();
let cachedWords = 0;

function evict(key: string): void {
  const entry = countCache.get(key);
  if (!entry) return;
  cachedWords -= entry.counts.size;
  countCache.delete(key);
}

function readCached(key: string, textHash: string): WordCounts | null {
  const entry = countCache.get(key);
  if (!entry || entry.textHash !== textHash) return null;
  countCache.delete(key);
  countCache.set(key, entry);
  return entry.counts;
}

function writeCached(key: string, textHash: string, counts: WordCounts): void {
  evict(key);
  countCache.set(key, { textHash, counts });
  cachedWords += counts.size;
  for (const oldest of countCache.keys()) {
    if (cachedWords <= MAX_CACHED_WORDS) break;
    evict(oldest);
  }
}

export interface LessonCoverageRow {
  lessonId: string;
  collectionId: string;
  counts: WordCounts;
}

/** Word counts of each lesson, from the cache where the text has not changed. */
export async function loadLessonCounts(
  userId: string,
  lang: LanguageCode,
  collectionId?: string,
): Promise<LessonCoverageRow[]> {
  const filter = collectionId === undefined ? '' : ' AND collectionId = ?';
  const params = collectionId === undefined ? [userId, lang] : [userId, lang, collectionId];
  const lessons = db
    .prepare(
      `SELECT id, collectionId FROM lessons
        WHERE userId = ? AND language = ? AND collectionId IS NOT NULL${filter}`,
    )
    .all(...params) as { id: string; collectionId: string }[];
  const readText = db.prepare(
    'SELECT textContent, segmentWords FROM lessons WHERE userId = ? AND id = ?',
  );

  const rows: LessonCoverageRow[] = [];
  for (const lesson of lessons) {
    const text = readText.get(userId, lesson.id) as LessonText | null;
    if (!text) continue;
    const key = JSON.stringify([userId, lesson.id]);
    const textHash = Bun.hash(
      `${lang}\0${text.segmentWords ?? ''}\0${text.textContent}`,
    ).toString();
    let counts = readCached(key, textHash);
    if (!counts) {
      counts = countLessonWords(lang, text);
      writeCached(key, textHash, counts);
      // A first count of a large library must not block other requests.
      await new Promise((resolve) => setImmediate(resolve));
    }
    rows.push({ lessonId: lesson.id, collectionId: lesson.collectionId, counts });
  }
  return rows;
}

function knownWordTest(userId: string, lang: LanguageCode): (word: string) => boolean {
  const rows = db
    .prepare(
      "SELECT word FROM knownWords WHERE userId = ? AND language = ? AND state IN ('known', 'ignored')",
    )
    .all(userId, lang) as { word: string }[];
  const known = new Set(rows.map((row) => row.word));
  return (word) => known.has(word);
}

function coverageBy(
  rows: LessonCoverageRow[],
  key: 'lessonId' | 'collectionId',
  isKnown: (word: string) => boolean,
): Record<string, WordCoverage> {
  const groups = new Map<string, WordCounts[]>();
  for (const row of rows) {
    const group = groups.get(row[key]);
    if (group) group.push(row.counts);
    else groups.set(row[key], [row.counts]);
  }
  const result: Record<string, WordCoverage> = {};
  for (const [id, counts] of groups) {
    const { wordTokens, knownTokens, knownPercent, newWords } = measureCoverage(counts, isKnown);
    if (wordTokens > 0) result[id] = { wordTokens, knownTokens, knownPercent, newWords };
  }
  return result;
}

export async function libraryCoverage(userId: string, lang: LanguageCode) {
  const rows = await loadLessonCounts(userId, lang);
  return coverageBy(rows, 'collectionId', knownWordTest(userId, lang));
}

export async function collectionCoverage(userId: string, lang: LanguageCode, collectionId: string) {
  const rows = await loadLessonCounts(userId, lang, collectionId);
  const isKnown = knownWordTest(userId, lang);
  return {
    collection: coverageBy(rows, 'collectionId', isKnown)[collectionId] ?? null,
    lessons: coverageBy(rows, 'lessonId', isKnown),
  };
}
