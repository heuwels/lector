import { randomUUID } from 'crypto';
import { db, type VocabSource, type VocabType } from '../../db';
import { resolveLanguage } from '../active-language';
import { readEnabledLanguages } from '../enabled-languages';
import { tokenHasScope } from '../auth';
import {
  foldWord,
  getLanguageConfig,
  LANGUAGES,
  normalizeText,
  type LanguageCode,
} from '../languages';
import { entitlements, type AtomicLimitCheck, type LimitVerdict } from '../entitlements';
import { validateOptionalLanguage, validateWordKey } from '../persisted-input';
import {
  aggregateGrowthCheck,
  batchGrowthCheck,
  growingRowCheck,
  utf8Bytes,
  vocabContentBytes,
} from '../storage-limits';
import { notifyVocabSaved } from '../lifecycle-email';
import {
  WORD_STATES,
  normalizeKnownWordUpdates,
  readKnownWordStates,
  saveKnownWordStates,
  type WordState,
} from '../known-words';
import { createStandaloneTextLesson } from '../text-lessons';
import { lessonReadingWords } from '../../routes/lessons';

export type JsonSchema = Record<string, unknown>;

export interface ToolContext {
  userId: string;
  scopes: readonly string[];
}

export interface ToolResult {
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: false;
    idempotentHint: boolean;
    openWorldHint: false;
  };
  scope: string;
  run: (args: Record<string, unknown>, ctx: ToolContext) => ToolResult;
}

/** Thrown inside a tool for bad input. It becomes a tool result with isError. */
class ToolInputError extends Error {}

const LEARNING_STATES = new Set<WordState>(['level1', 'level2', 'level3', 'level4']);
const LIST_WORDS_DEFAULT_LIMIT = 500;
const LIST_WORDS_MAX_LIMIT = 2000;
const LIST_LESSONS_DEFAULT_LIMIT = 20;
const LIST_LESSONS_MAX_LIMIT = 100;
const MARK_WORDS_MAX = 500;
const SAVE_WORDS_MAX = 100;
const ASSISTANT_SOURCE: VocabSource = 'assistant';
const LESSON_TITLE_MAX_CHARS = 200;
/** get_lesson returns at most this many UTF-16 code units of lesson text. */
const LESSON_TEXT_MAX_CHARS = 100_000;
const COVERAGE_UNKNOWN_SAMPLE = 50;

const languageProperty: JsonSchema = {
  type: 'string',
  description:
    'A Lector language code, for example "af" or "de". Leave it out to use the active language of the learner.',
};

const LIST_STATE_FILTERS = [...WORD_STATES, 'learning'] as const;

function ok(structured: Record<string, unknown>): ToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(structured) }],
    structuredContent: structured,
  };
}

function toolError(message: string): ToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

function planLimitError(verdict: Exclude<LimitVerdict, { allowed: true }>): ToolResult {
  const detail = {
    error: 'plan_limit',
    metric: verdict.metric,
    limit: verdict.limit,
    used: verdict.used,
    requested: verdict.requested,
    plan: verdict.plan,
    upgrade: verdict.upgrade,
  };
  return {
    content: [
      {
        type: 'text',
        text: `The Lector plan limit "${verdict.metric}" stops this change (limit ${verdict.limit}, used ${verdict.used}). Nothing was saved.`,
      },
    ],
    structuredContent: detail,
    isError: true,
  };
}

function rejectUnknownKeys(args: Record<string, unknown>, allowed: readonly string[]): void {
  const unknown = Object.keys(args).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw new ToolInputError(`Unknown argument: ${unknown.join(', ')}`);
  }
}

function languageArg(args: Record<string, unknown>, ctx: ToolContext): LanguageCode {
  const error = validateOptionalLanguage(args.language);
  if (error) throw new ToolInputError(error);
  return resolveLanguage(args.language as string | undefined, ctx.userId);
}

function intArg(
  args: Record<string, unknown>,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const value = args[name];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new ToolInputError(`${name} must be an integer from ${min} to ${max}`);
  }
  return value;
}

function requiredString(args: Record<string, unknown>, name: string): string {
  const value = args[name];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ToolInputError(`${name} must be a non-empty string`);
  }
  return value;
}

function languageSummary(code: LanguageCode) {
  return { code, name: LANGUAGES[code].name };
}

/** The stored forms a vocab row can have for a folded word: as is, capitalised, upper case. */
function storedFormCandidates(word: string): string[] {
  const capitalised = word.charAt(0).toUpperCase() + word.slice(1);
  return [...new Set([word, capitalised, word.toUpperCase()])];
}

const VOCAB_QUERY_CHUNK = 300;

interface StoredVocab {
  id: string;
  text: string;
  type: VocabType;
  sentence: string;
  translation: string;
}

/**
 * Folded word -> the vocab rows of that word, newest first. Reads only the rows
 * whose text is one of the candidate forms, then confirms each by fold.
 */
function vocabRowsByFold(userId: string, lang: LanguageCode, words: Iterable<string>) {
  const rowsByWord = new Map<string, StoredVocab[]>();
  const wanted = new Set(words);
  if (wanted.size === 0) return rowsByWord;
  const pack = getLanguageConfig(lang);
  const candidates = [...new Set([...wanted].flatMap(storedFormCandidates))];
  for (let i = 0; i < candidates.length; i += VOCAB_QUERY_CHUNK) {
    const chunk = candidates.slice(i, i + VOCAB_QUERY_CHUNK);
    const rows = db
      .prepare(
        `SELECT id, text, type, sentence, translation FROM vocab
          WHERE userId = ? AND language = ?
            AND text IN (${chunk.map(() => '?').join(', ')})
          ORDER BY createdAt DESC`,
      )
      .all(userId, lang, ...chunk) as StoredVocab[];
    for (const row of rows) {
      const key = foldWord(row.text, pack);
      if (!wanted.has(key)) continue;
      const list = rowsByWord.get(key) ?? [];
      list.push(row);
      rowsByWord.set(key, list);
    }
  }
  return rowsByWord;
}

/** Folded word -> the newest saved meaning of that word. */
function meaningsFor(userId: string, lang: LanguageCode, words: readonly string[]) {
  const meanings = new Map<string, string>();
  for (const [word, rows] of vocabRowsByFold(userId, lang, words)) {
    const meaning = rows.find((row) => row.type === 'word' && row.translation)?.translation;
    if (meaning) meanings.set(word, meaning);
  }
  return meanings;
}

function wordCoverage(
  userId: string,
  lang: LanguageCode,
  lesson: { textContent: string; segmentWords: string | null },
) {
  const pack = getLanguageConfig(lang);
  const tokens = lessonReadingWords(lesson, pack).map((word) => foldWord(word, pack));
  const states = readKnownWordStates(userId, lang, tokens);
  let known = 0;
  const unknown = new Set<string>();
  for (const token of tokens) {
    const state = states.get(token);
    if (state === 'known' || state === 'ignored') known += 1;
    else unknown.add(token);
  }
  return {
    wordTokens: tokens.length,
    knownTokens: known,
    knownPercent: tokens.length === 0 ? 0 : Math.round((known / tokens.length) * 1000) / 10,
    wordsNotKnown: [...unknown].slice(0, COVERAGE_UNKNOWN_SAMPLE),
  };
}

const getProgress: ToolDefinition = {
  name: 'get_progress',
  title: 'Get learner progress',
  description:
    'Shows the languages of the learner and the active language. It also gives the number of words in each state and the number of due practice cards. Call this tool first.',
  inputSchema: {
    type: 'object',
    properties: { language: languageProperty },
    additionalProperties: false,
  },
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  scope: 'vocab:read',
  run(args, ctx) {
    rejectUnknownKeys(args, ['language']);
    const lang = languageArg(args, ctx);
    const active = resolveLanguage(undefined, ctx.userId);
    const enabled = readEnabledLanguages(ctx.userId);
    const languages = (enabled.length > 0 ? enabled : [active]).map(languageSummary);

    const wordCounts: Record<string, number> = {};
    for (const state of WORD_STATES) wordCounts[state] = 0;
    const rows = db
      .prepare(
        'SELECT state, COUNT(*) AS n FROM knownWords WHERE userId = ? AND language = ? GROUP BY state',
      )
      .all(ctx.userId, lang) as Array<{ state: string; n: number }>;
    let total = 0;
    for (const row of rows) {
      wordCounts[row.state] = row.n;
      total += row.n;
    }
    // Same definition of due as GET /api/cloze/counts.
    const due = db
      .prepare(
        `SELECT COUNT(*) AS n FROM clozeSentences
          WHERE userId = ? AND language = ? AND nextReview <= ? AND reviewCount > 0
            AND (blacklisted = 0 OR blacklisted IS NULL)`,
      )
      .get(ctx.userId, lang, new Date().toISOString()) as { n: number };
    const lessons = db
      .prepare('SELECT COUNT(*) AS n FROM lessons WHERE userId = ? AND language = ?')
      .get(ctx.userId, lang) as { n: number };

    return ok({
      language: languageSummary(lang),
      activeLanguage: active,
      languages,
      wordCounts: { ...wordCounts, total },
      dueCards: due.n,
      lessonCount: lessons.n,
    });
  },
};

const listWords: ToolDefinition = {
  name: 'list_words',
  title: 'List words',
  description:
    'Lists the words of the learner in one language, with the state and the saved meaning of each word. Use state "known" to get the words that the learner knows. The state "learning" gives the words at level1 to level4. The result has pages. Call again with nextOffset until nextOffset is null.',
  inputSchema: {
    type: 'object',
    properties: {
      language: languageProperty,
      state: {
        type: 'string',
        enum: LIST_STATE_FILTERS,
        description: 'Return only the words in this state. Leave it out to return all words.',
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: LIST_WORDS_MAX_LIMIT,
        default: LIST_WORDS_DEFAULT_LIMIT,
        description: 'The maximum number of words in one page.',
      },
      offset: {
        type: 'integer',
        minimum: 0,
        default: 0,
        description: 'The position of the first word. Use nextOffset from the last page.',
      },
    },
    additionalProperties: false,
  },
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  scope: 'vocab:read',
  run(args, ctx) {
    rejectUnknownKeys(args, ['language', 'state', 'limit', 'offset']);
    const lang = languageArg(args, ctx);
    const limit = intArg(args, 'limit', LIST_WORDS_DEFAULT_LIMIT, 1, LIST_WORDS_MAX_LIMIT);
    const offset = intArg(args, 'offset', 0, 0, Number.MAX_SAFE_INTEGER);
    const state = args.state;
    if (state !== undefined && !(LIST_STATE_FILTERS as readonly unknown[]).includes(state)) {
      throw new ToolInputError(`state must be one of: ${LIST_STATE_FILTERS.join(', ')}`);
    }
    const states: string[] =
      state === undefined ? [] : state === 'learning' ? [...LEARNING_STATES] : [state as string];
    const stateClause =
      states.length > 0 ? ` AND state IN (${states.map(() => '?').join(', ')})` : '';
    const params = [ctx.userId, lang, ...states];

    const total = (
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM knownWords WHERE userId = ? AND language = ?${stateClause}`,
        )
        .get(...params) as { n: number }
    ).n;
    const rows = db
      .prepare(
        `SELECT word, state FROM knownWords WHERE userId = ? AND language = ?${stateClause}
          ORDER BY word ASC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as Array<{ word: string; state: string }>;
    const meanings = meaningsFor(
      ctx.userId,
      lang,
      rows.map((row) => row.word),
    );
    const nextOffset = offset + rows.length < total ? offset + rows.length : null;

    return ok({
      language: lang,
      total,
      offset,
      nextOffset,
      words: rows.map((row) => ({
        word: row.word,
        state: row.state,
        meaning: meanings.get(row.word) ?? null,
      })),
    });
  },
};

const listLessons: ToolDefinition = {
  name: 'list_lessons',
  title: 'List recent lessons',
  description:
    'Lists the most recent lessons in one language, newest first. The result has no lesson text. Use get_lesson to read the text.',
  inputSchema: {
    type: 'object',
    properties: {
      language: languageProperty,
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: LIST_LESSONS_MAX_LIMIT,
        default: LIST_LESSONS_DEFAULT_LIMIT,
        description: 'The maximum number of lessons.',
      },
    },
    additionalProperties: false,
  },
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  scope: 'collections:read',
  run(args, ctx) {
    rejectUnknownKeys(args, ['language', 'limit']);
    const lang = languageArg(args, ctx);
    const limit = intArg(args, 'limit', LIST_LESSONS_DEFAULT_LIMIT, 1, LIST_LESSONS_MAX_LIMIT);
    const lessons = db
      .prepare(
        `SELECT l.id, l.title, l.collectionId, c.title AS collectionTitle, l.wordCount,
                l.progress_percentComplete AS percentComplete, l.createdAt, l.lastReadAt
           FROM lessons l
           LEFT JOIN collections c ON c.id = l.collectionId AND c.userId = l.userId
          WHERE l.userId = ? AND l.language = ?
          ORDER BY l.createdAt DESC, l.id ASC
          LIMIT ?`,
      )
      .all(ctx.userId, lang, limit);
    return ok({ language: lang, lessons });
  },
};

const getLesson: ToolDefinition = {
  name: 'get_lesson',
  title: 'Get a lesson',
  description:
    'Gives the title, the language, and the text of one lesson. Get the lesson id from list_lessons. The tool cuts a very long text and sets truncated to true.',
  inputSchema: {
    type: 'object',
    properties: {
      lesson_id: { type: 'string', description: 'The id of the lesson.' },
    },
    required: ['lesson_id'],
    additionalProperties: false,
  },
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  scope: 'collections:read',
  run(args, ctx) {
    rejectUnknownKeys(args, ['lesson_id']);
    const id = requiredString(args, 'lesson_id');
    const lesson = db
      .prepare(
        `SELECT id, collectionId, title, textContent, wordCount, language, createdAt, lastReadAt
           FROM lessons WHERE id = ? AND userId = ?`,
      )
      .get(id, ctx.userId) as
      | {
          id: string;
          collectionId: string | null;
          title: string;
          textContent: string;
          wordCount: number;
          language: string;
          createdAt: string;
          lastReadAt: string;
        }
      | undefined;
    if (!lesson) {
      return toolError(`No lesson with id "${id}".`);
    }
    const truncated = lesson.textContent.length > LESSON_TEXT_MAX_CHARS;
    const { textContent, ...rest } = lesson;
    return ok({
      ...rest,
      text: truncated ? textContent.slice(0, LESSON_TEXT_MAX_CHARS) : textContent,
      truncated,
    });
  },
};

const createLesson: ToolDefinition = {
  name: 'create_lesson',
  title: 'Save a text as a lesson',
  description:
    'Saves a text as a new lesson in the library of the learner. Lector puts the lesson in a new collection with the same title. Plain text and Markdown are both correct. The result gives the lesson id and the percentage of words in the text that the learner knows.',
  inputSchema: {
    type: 'object',
    properties: {
      title: {
        type: 'string',
        maxLength: LESSON_TITLE_MAX_CHARS,
        description: 'The title of the lesson.',
      },
      text: { type: 'string', description: 'The text of the lesson, in the target language.' },
      language: languageProperty,
    },
    required: ['title', 'text'],
    additionalProperties: false,
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  scope: 'collections:write',
  run(args, ctx) {
    rejectUnknownKeys(args, ['title', 'text', 'language']);
    const title = requiredString(args, 'title').trim();
    if (title.length > LESSON_TITLE_MAX_CHARS) {
      throw new ToolInputError(`title must be at most ${LESSON_TITLE_MAX_CHARS} characters`);
    }
    const text = requiredString(args, 'text');
    const lang = languageArg(args, ctx);
    const result = createStandaloneTextLesson(ctx.userId, lang, {
      title,
      author: 'AI assistant',
      textContent: text,
    });
    if (!result.verdict.allowed) return planLimitError(result.verdict);
    if (!('lessonId' in result)) return toolError('The lesson was not saved.');
    const stored = db
      .prepare('SELECT textContent, segmentWords FROM lessons WHERE id = ? AND userId = ?')
      .get(result.lessonId, ctx.userId) as { textContent: string; segmentWords: string | null };
    return ok({
      lessonId: result.lessonId,
      collectionId: result.collectionId,
      language: lang,
      title,
      wordCount: result.wordCount,
      coverage: wordCoverage(ctx.userId, lang, stored),
    });
  },
};

const markWords: ToolDefinition = {
  name: 'mark_words',
  title: 'Set the state of words',
  description:
    'Sets words to known, learning, or ignored for the learner. Use it only when the learner tells you to. A word that is already at a learning level keeps its level when you set it to learning.',
  inputSchema: {
    type: 'object',
    properties: {
      words: {
        type: 'array',
        items: { type: 'string' },
        minItems: 1,
        maxItems: MARK_WORDS_MAX,
        description: 'The words, as they appear in a text.',
      },
      state: { type: 'string', enum: ['known', 'learning', 'ignored'] },
      language: languageProperty,
    },
    required: ['words', 'state'],
    additionalProperties: false,
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  scope: 'vocab:write',
  run(args, ctx) {
    rejectUnknownKeys(args, ['words', 'state', 'language']);
    const words = args.words;
    if (!Array.isArray(words) || words.length === 0 || words.length > MARK_WORDS_MAX) {
      throw new ToolInputError(`words must be an array of 1 to ${MARK_WORDS_MAX} strings`);
    }
    const state = args.state;
    if (state !== 'known' && state !== 'learning' && state !== 'ignored') {
      throw new ToolInputError('state must be one of: known, learning, ignored');
    }
    const lang = languageArg(args, ctx);
    const target: WordState = state === 'learning' ? 'level1' : state;
    const normalized = normalizeKnownWordUpdates(
      words.map((word) => ({ word, state: target })),
      lang,
    );
    if (!normalized.ok) throw new ToolInputError(normalized.error);

    if (state === 'learning') {
      const existing = readKnownWordStates(ctx.userId, lang, normalized.words.keys());
      for (const [word, current] of existing) {
        if (LEARNING_STATES.has(current)) normalized.words.set(word, current);
      }
    }
    const { verdict } = saveKnownWordStates(ctx.userId, lang, normalized.words);
    if (!verdict.allowed) return planLimitError(verdict);

    return ok({
      language: lang,
      updated: [...normalized.words].map(([word, wordState]) => ({ word, state: wordState })),
    });
  },
};

interface WordToSave {
  text: string;
  type: VocabType;
  sentence: string;
  translation: string;
  state: 'learning' | 'known';
}

const SAVE_WORD_KEYS = ['text', 'sentence', 'translation', 'type', 'state'] as const;

function itemString(item: Record<string, unknown>, field: string, label: string): string {
  const value = item[field];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ToolInputError(`${label}.${field} must be a non-empty string`);
  }
  return normalizeText(value.trim());
}

/** Validates the items and folds each text. A repeated text keeps its first item. */
function parseWordsToSave(value: unknown, lang: LanguageCode): WordToSave[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > SAVE_WORDS_MAX) {
    throw new ToolInputError(`words must be an array of 1 to ${SAVE_WORDS_MAX} objects`);
  }
  const pack = getLanguageConfig(lang);
  const byText = new Map<string, WordToSave>();
  value.forEach((raw, index) => {
    const label = `words[${index}]`;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new ToolInputError(`${label} must be an object`);
    }
    const item = raw as Record<string, unknown>;
    const unknown = Object.keys(item).filter(
      (key) => !(SAVE_WORD_KEYS as readonly string[]).includes(key),
    );
    if (unknown.length > 0) {
      throw new ToolInputError(`${label} has an unknown field: ${unknown.join(', ')}`);
    }
    const written = itemString(item, 'text', label);
    const text = foldWord(written, pack);
    const textError = validateWordKey(text, `${label}.text`);
    if (textError) throw new ToolInputError(textError);
    const type = item.type ?? (/\s/u.test(written) ? 'phrase' : 'word');
    if (type !== 'word' && type !== 'phrase') {
      throw new ToolInputError(`${label}.type must be "word" or "phrase"`);
    }
    const state = item.state ?? 'learning';
    if (state !== 'learning' && state !== 'known') {
      throw new ToolInputError(`${label}.state must be "learning" or "known"`);
    }
    const sentence = itemString(item, 'sentence', label);
    const translation = itemString(item, 'translation', label);
    if (!byText.has(text)) byText.set(text, { text, type, sentence, translation, state });
  });
  return [...byText.values()];
}

type SaveStatus = 'created' | 'updated' | 'existing';

const saveWords: ToolDefinition = {
  name: 'save_words',
  title: 'Save words to the vocabulary',
  description:
    'Saves words or phrases to the vocabulary of the learner, with the sentence where the learner met each one and its meaning. Lector saves them as the reader does, so the learner can practise them and send them to Anki. Use it when the learner meets a new word in the conversation and agrees to save it. A word that is already saved keeps its state. Lector adds a sentence or a meaning to it only where it has none.',
  inputSchema: {
    type: 'object',
    properties: {
      words: {
        type: 'array',
        minItems: 1,
        maxItems: SAVE_WORDS_MAX,
        items: {
          type: 'object',
          properties: {
            text: {
              type: 'string',
              description: 'The word or phrase in the target language, as it appears in a text.',
            },
            sentence: {
              type: 'string',
              description:
                'A full sentence in the target language that contains the word. Use the sentence from the conversation.',
            },
            translation: {
              type: 'string',
              description:
                'The meaning of the word in this sentence, in the language of the learner.',
            },
            type: {
              type: 'string',
              enum: ['word', 'phrase'],
              description: 'Leave it out to use "phrase" for a text with a space in it.',
            },
            state: {
              type: 'string',
              enum: ['learning', 'known'],
              default: 'learning',
              description:
                'The state of a new word. Use "known" only when the learner says so. A word that the learner already studies keeps its level.',
            },
          },
          required: ['text', 'sentence', 'translation'],
          additionalProperties: false,
        },
      },
      language: languageProperty,
    },
    required: ['words'],
    additionalProperties: false,
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  scope: 'vocab:write',
  run(args, ctx) {
    rejectUnknownKeys(args, ['words', 'language']);
    const lang = languageArg(args, ctx);
    const items = parseWordsToSave(args.words, lang);
    const stored = vocabRowsByFold(
      ctx.userId,
      lang,
      items.map((item) => item.text),
    );
    const knownStates = readKnownWordStates(
      ctx.userId,
      lang,
      items.map((item) => item.text),
    );

    const now = new Date().toISOString();
    const inserts: Array<WordToSave & { id: string; wordState: WordState }> = [];
    const updates: Array<{ id: string; sentence: string; translation: string }> = [];
    const results: Array<{
      id: string;
      text: string;
      type: VocabType;
      state: WordState;
      status: SaveStatus;
    }> = [];
    let vocabGrowth = 0;
    let largestVocabRow = 0;

    for (const item of items) {
      const rows = stored.get(item.text) ?? [];
      const existing = rows.find((row) => row.type === item.type) ?? rows[0];
      const knownState = knownStates.get(item.text);
      if (existing) {
        const sentence = existing.sentence || item.sentence;
        const translation = existing.translation || item.translation;
        const changed = sentence !== existing.sentence || translation !== existing.translation;
        if (changed) {
          updates.push({ id: existing.id, sentence, translation });
          const next = vocabContentBytes({ text: existing.text, sentence, translation });
          vocabGrowth += next - vocabContentBytes(existing);
          largestVocabRow = Math.max(largestVocabRow, next);
        }
        results.push({
          id: existing.id,
          text: existing.text,
          type: existing.type,
          state: knownState ?? 'new',
          status: changed ? 'updated' : 'existing',
        });
        continue;
      }
      const wordState: WordState =
        item.state === 'known'
          ? 'known'
          : knownState && knownState !== 'new'
            ? knownState
            : 'level1';
      const id = randomUUID();
      inserts.push({ ...item, id, wordState });
      const bytes = vocabContentBytes(item);
      vocabGrowth += bytes;
      largestVocabRow = Math.max(largestVocabRow, bytes);
      results.push({ id, text: item.text, type: item.type, state: wordState, status: 'created' });
    }

    const newKnownWords = inserts.filter((item) => !knownStates.has(item.text));
    const knownGrowth = newKnownWords.reduce((total, item) => total + utf8Bytes(item.text), 0);
    const checks: AtomicLimitCheck[] = [
      ...(inserts.length > 0
        ? [{ metric: 'maxVocabEntries' as const, requested: inserts.length }]
        : []),
      ...growingRowCheck('maxVocabEntryBytes', largestVocabRow),
      ...aggregateGrowthCheck('maxVocabTextBytesTotal', vocabGrowth),
      ...(newKnownWords.length > 0
        ? [{ metric: 'maxKnownWords' as const, requested: newKnownWords.length }]
        : []),
      ...growingRowCheck(
        'maxKnownWordBytes',
        newKnownWords.reduce((largest, item) => Math.max(largest, utf8Bytes(item.text)), 0),
      ),
      ...aggregateGrowthCheck('maxKnownWordsTextBytesTotal', knownGrowth),
      ...batchGrowthCheck(vocabGrowth + knownGrowth),
    ];

    const insertVocab = db.prepare(
      `INSERT INTO vocab (id, text, type, sentence, translation, state, stateUpdatedAt, reviewCount,
                          bookId, chapter, createdAt, pushedToAnki, ankiNoteId, language, userId, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, 0, NULL, ?, ?, ?)`,
    );
    const updateVocab = db.prepare(
      'UPDATE vocab SET sentence = ?, translation = ? WHERE userId = ? AND id = ?',
    );
    const upsertKnown = db.prepare(
      `INSERT INTO knownWords (userId, word, language, state) VALUES (?, ?, ?, ?)
       ON CONFLICT(userId, word, language) DO UPDATE SET state = excluded.state`,
    );
    const verdict = entitlements.reserveCount(ctx.userId, checks, () => {
      for (const item of inserts) {
        insertVocab.run(
          item.id,
          item.text,
          item.type,
          item.sentence,
          item.translation,
          item.wordState,
          now,
          now,
          lang,
          ctx.userId,
          ASSISTANT_SOURCE,
        );
        if (knownStates.get(item.text) !== item.wordState) {
          upsertKnown.run(ctx.userId, item.text, lang, item.wordState);
        }
      }
      for (const update of updates) {
        updateVocab.run(update.sentence, update.translation, ctx.userId, update.id);
      }
    });
    if (!verdict.allowed) return planLimitError(verdict);
    if (inserts.length > 0) void notifyVocabSaved(ctx.userId);

    const count = (status: SaveStatus) => results.filter((r) => r.status === status).length;
    return ok({
      language: lang,
      created: count('created'),
      updated: count('updated'),
      existing: count('existing'),
      words: results,
    });
  },
};

export const TOOLS: readonly ToolDefinition[] = [
  getProgress,
  listWords,
  listLessons,
  getLesson,
  createLesson,
  markWords,
  saveWords,
];

export function listToolDescriptors() {
  return TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({
    name,
    title,
    description,
    inputSchema,
    annotations,
  }));
}

export function findTool(name: string): ToolDefinition | undefined {
  return TOOLS.find((tool) => tool.name === name);
}

export function callTool(
  tool: ToolDefinition,
  args: Record<string, unknown>,
  ctx: ToolContext,
): ToolResult {
  if (!tokenHasScope([...ctx.scopes], tool.scope)) {
    return toolError(`The API token needs the "${tool.scope}" scope for ${tool.name}.`);
  }
  try {
    return tool.run(args, ctx);
  } catch (err) {
    if (err instanceof ToolInputError) return toolError(err.message);
    throw err;
  }
}
