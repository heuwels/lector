import { db } from '../db';
import { resolveLanguage } from './active-language';
import type { LanguageCode } from './languages';
import { canRunLlmJob, createJobQueue, defaultLlmJobDeps, type LlmJobDeps } from './llm-jobs';
import {
  hashText,
  learnerWords,
  pendingBatches,
  segmentText,
  simplifyBatch,
  selectRun,
  splitParagraphs,
  type Complete,
  type SimplifiedText,
} from './text-simplify';
import { lessonCoverage } from './word-coverage';

/** `limit` means that the plan had no LLM requests left. NULL means that no job waits or failed. */
export type SimplifyStatus = 'pending' | 'processing' | 'error' | 'limit';

interface QueuedLesson {
  userId: string;
  id: string;
  language: string;
}

interface StoredLesson {
  textContent: string;
  segmentWords: string | null;
  sourceType: string | null;
  simplified: string | null;
  simplifiedStatus: SimplifyStatus | null;
}

class PlanLimitError extends Error {}

function readLesson(userId: string, id: string): StoredLesson | null {
  return db
    .prepare(
      `SELECT textContent, segmentWords, sourceType, simplified, simplifiedStatus
         FROM lessons WHERE userId = ? AND id = ?`,
    )
    .get(userId, id) as StoredLesson | null;
}

/** The stored result, or null when there is none for the current text. */
function readSimplified(lesson: StoredLesson): SimplifiedText | null {
  if (!lesson.simplified) return null;
  const stored = JSON.parse(lesson.simplified) as SimplifiedText;
  return stored.textHash === hashText(lesson.textContent) ? stored : null;
}

const isRunning = (status: SimplifyStatus | null) =>
  status === 'pending' || status === 'processing';

/**
 * Queues one run. It continues a run that stopped, or takes the next part of
 * the lesson. When the whole lesson is complete, it starts again.
 * `position` is where the learner reads, from 0 to 1.
 */
export function queueSimplify(userId: string, lessonId: string, position = 0): void {
  const lesson = readLesson(userId, lessonId);
  if (!lesson || isRunning(lesson.simplifiedStatus)) return;

  let simplified = readSimplified(lesson);
  if (!simplified?.paragraphs.some((p) => p.text === null)) {
    simplified = {
      textHash: hashText(lesson.textContent),
      createdAt: new Date().toISOString(),
      paragraphs: splitParagraphs(lesson.textContent, {
        isTranscript: lesson.sourceType === 'youtube',
      }),
      run: [],
    };
  }
  if (pendingBatches(simplified).length === 0) {
    simplified.run = selectRun(simplified.paragraphs, position);
  }
  db.prepare(
    "UPDATE lessons SET simplifiedStatus = 'pending', simplified = ? WHERE userId = ? AND id = ?",
  ).run(JSON.stringify(simplified), userId, lessonId);
  queue.pump();
}

function setStatus(row: QueuedLesson, status: SimplifyStatus | null): void {
  db.prepare(
    `UPDATE lessons SET simplifiedStatus = ?
      WHERE userId = ? AND id = ? AND simplifiedStatus = 'processing'`,
  ).run(status, row.userId, row.id);
}

/** Saves the progress. False when the lesson changed or is gone, so the job must stop. */
function save(row: QueuedLesson, sourceText: string, simplified: SimplifiedText): boolean {
  return (
    db
      .prepare(
        `UPDATE lessons SET simplified = ?
          WHERE userId = ? AND id = ? AND simplifiedStatus = 'processing' AND textContent = ?`,
      )
      .run(JSON.stringify(simplified), row.userId, row.id, sourceText).changes > 0
  );
}

function readWordStates(userId: string, lang: LanguageCode): Map<string, string> {
  const rows = db
    .prepare('SELECT word, state FROM knownWords WHERE userId = ? AND language = ?')
    .all(userId, lang) as { word: string; state: string }[];
  return new Map(rows.map((row) => [row.word, row.state]));
}

export async function processLesson(
  row: QueuedLesson,
  deps: LlmJobDeps = defaultLlmJobDeps,
): Promise<void> {
  db.prepare("UPDATE lessons SET simplifiedStatus = 'processing' WHERE userId = ? AND id = ?").run(
    row.userId,
    row.id,
  );
  const lesson = readLesson(row.userId, row.id);
  if (!lesson) return;

  const lang = resolveLanguage(row.language, row.userId);
  const source = lesson.textContent;
  const simplified = readSimplified(lesson);
  if (!simplified) return setStatus(row, null);
  const learner = learnerWords(readWordStates(row.userId, lang), source, lang);

  const complete: Complete = async (run) => {
    const verdict = deps.engine.reserve(row.userId, 'llmRequestsPerMonth');
    if (!verdict.allowed) throw new PlanLimitError('No LLM requests left');
    try {
      return await run(deps.providerForUser(row.userId, { byok: verdict.reservation.byok }));
    } catch (error) {
      deps.engine.refund(verdict.reservation);
      throw error;
    }
  };

  try {
    for (const batch of pendingBatches(simplified, lang)) {
      const originals = new Map(batch.map((i) => [i, simplified.paragraphs[i].original]));
      const answers = await simplifyBatch(complete, lang, learner, originals);
      for (const [i, original] of originals) {
        simplified.paragraphs[i].text = answers.get(i) ?? original;
      }
      if (!save(row, source, simplified)) break;
    }
    setStatus(row, null);
  } catch (error) {
    if (error instanceof PlanLimitError) return setStatus(row, 'limit');
    console.error(`[simplify] lesson ${row.id} failed:`, error);
    setStatus(row, 'error');
  }
}

/** The text to look up readings for: the lesson, and its simplified version when it has one. */
export function textWithSimplified(userId: string, lessonId: string): string | null {
  const lesson = readLesson(userId, lessonId);
  if (!lesson) return null;
  const stored = readSimplified(lesson);
  if (!stored) return null;
  return [lesson.textContent, ...stored.paragraphs.map((p) => p.text ?? '')].join('\n\n');
}

/** What the reader needs. The paragraphs are absent while the job runs. */
export function describeSimplified(userId: string, lessonId: string, lang: LanguageCode) {
  const lesson = readLesson(userId, lessonId);
  if (!lesson) return null;
  const stored = readSimplified(lesson);
  const running = isRunning(lesson.simplifiedStatus);
  const base = {
    status: stored || running ? lesson.simplifiedStatus : null,
    canSimplify: canRunLlmJob(userId),
    done: stored?.run.filter((i) => stored.paragraphs[i].text !== null).length ?? 0,
    total: stored?.run.length ?? 0,
    hasMore: stored?.paragraphs.some((p) => p.text === null) ?? false,
    createdAt: stored?.createdAt ?? null,
    paragraphs: null,
    segmentWords: null,
    coverage: null,
  };
  const hasResult = stored?.paragraphs.some((p) => p.text !== null && p.text !== p.original);
  const isComplete = stored?.paragraphs.every((p) => p.text !== null);
  if (!stored || running || !(hasResult || isComplete)) return base;

  const paragraphs = stored.paragraphs.map(({ original, text }) => ({
    original,
    text: text ?? original,
  }));
  const text = paragraphs.map((p) => p.text).join('\n\n');
  // The reader shows both versions of a paragraph, so one word list must split both.
  const both = segmentText(`${lesson.textContent}\n\n${text}`, lang);
  return {
    ...base,
    paragraphs,
    segmentWords: both.segmentWords,
    coverage: {
      original: lessonCoverage(userId, lang, lesson).knownPercent,
      simplified: lessonCoverage(userId, lang, segmentText(text, lang)).knownPercent,
    },
  };
}

/** Puts back the jobs that a restart stopped. */
export function resetStaleSimplify(): void {
  db.prepare(
    "UPDATE lessons SET simplifiedStatus = 'pending' WHERE simplifiedStatus = 'processing'",
  ).run();
}

const queue = createJobQueue<QueuedLesson>({
  name: 'simplify',
  pending: (limit) =>
    db
      .prepare(
        `SELECT userId, id, language FROM lessons
          WHERE simplifiedStatus = 'pending' ORDER BY lastReadAt, id LIMIT ?`,
      )
      .all(limit) as QueuedLesson[],
  run: (row) => processLesson(row),
  fail: (row) => setStatus(row, 'error'),
  resetStale: resetStaleSimplify,
});

export const startSimplifyQueue = queue.start;
