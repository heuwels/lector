import { db } from '../db';
import { foldWord, type LanguageCode, getLanguageConfig } from './languages';
import { entitlements, type AtomicLimitCheck, type LimitVerdict } from './entitlements';
import {
  aggregateGrowthCheck,
  batchGrowthCheck,
  growingRowCheck,
  utf8Bytes,
} from './storage-limits';
import { validateEnum, validateWordKey } from './persisted-input';

export const WORD_STATES = new Set([
  'new',
  'level1',
  'level2',
  'level3',
  'level4',
  'known',
  'ignored',
] as const);

export type WordState = typeof WORD_STATES extends Set<infer T> ? T : never;

/**
 * Validate and fold word-state updates. The result is keyed by folded word
 * (#289), so every client (UI, PAT, CLI, MCP) lands on the same key.
 */
export function normalizeKnownWordUpdates(
  updates: ReadonlyArray<{ word?: unknown; state?: unknown }>,
  lang: LanguageCode,
): { ok: true; words: Map<string, WordState> } | { ok: false; error: string } {
  const pack = getLanguageConfig(lang);
  const words = new Map<string, WordState>();
  for (const update of updates) {
    if (typeof update?.word !== 'string' || typeof update.state !== 'string') {
      return { ok: false, error: 'Each update requires string word and state fields' };
    }
    const wordError = validateWordKey(update.word);
    if (wordError) return { ok: false, error: wordError };
    const stateError = validateEnum(update.state, 'state', WORD_STATES, { optional: false });
    if (stateError) return { ok: false, error: stateError };
    const word = foldWord(update.word, pack);
    const foldedError = validateWordKey(word);
    if (foldedError) return { ok: false, error: foldedError };
    words.set(word, update.state as WordState);
  }
  return { ok: true, words };
}

/** The stored state of each folded word that has a row. */
export function readKnownWordStates(
  userId: string,
  lang: LanguageCode,
  words: Iterable<string>,
): Map<string, WordState> {
  const wanted = new Set(words);
  const states = new Map<string, WordState>();
  if (wanted.size === 0) return states;
  const rows = db
    .prepare('SELECT word, state FROM knownWords WHERE userId = ? AND language = ?')
    .all(userId, lang) as Array<{ word: string; state: WordState }>;
  for (const row of rows) {
    if (wanted.has(row.word)) states.set(row.word, row.state);
  }
  return states;
}

/**
 * Upsert folded word states under the plan's known-word limits, atomically.
 * With `onlyNew`, a word that already has a state other than `new` is left
 * alone. `saved` lists the words written, in input order.
 */
export function saveKnownWordStates(
  userId: string,
  lang: LanguageCode,
  words: ReadonlyMap<string, WordState>,
  options: { onlyNew?: boolean } = {},
): { verdict: LimitVerdict; saved: string[] } {
  const existing = new Map(
    (
      db
        .prepare('SELECT word, state FROM knownWords WHERE userId = ? AND language = ?')
        .all(userId, lang) as Array<{ word: string; state: string }>
    ).map((row) => [row.word, row.state]),
  );
  const toSave = new Map(words);
  if (options.onlyNew) {
    for (const word of [...toSave.keys()]) {
      const state = existing.get(word);
      if (state !== undefined && state !== 'new') toSave.delete(word);
    }
  }
  const newWords = [...toSave.keys()].filter((word) => !existing.has(word));
  const growthBytes = newWords.reduce((total, word) => total + utf8Bytes(word), 0);
  const largestWordBytes = newWords.reduce(
    (largest, word) => Math.max(largest, utf8Bytes(word)),
    0,
  );
  const checks: AtomicLimitCheck[] = [
    ...(newWords.length > 0
      ? [{ metric: 'maxKnownWords' as const, requested: newWords.length }]
      : []),
    ...growingRowCheck('maxKnownWordBytes', largestWordBytes),
    ...aggregateGrowthCheck('maxKnownWordsTextBytesTotal', growthBytes),
    ...batchGrowthCheck(growthBytes),
  ];

  const stmt = db.prepare(
    `INSERT INTO knownWords (userId, word, language, state) VALUES (?, ?, ?, ?)
     ON CONFLICT(userId, word, language) DO UPDATE SET state = excluded.state`,
  );
  const verdict = entitlements.reserveCount(userId, checks, () => {
    for (const [word, state] of toSave) stmt.run(userId, word, lang, state);
  });
  return { verdict, saved: [...toSave.keys()] };
}
