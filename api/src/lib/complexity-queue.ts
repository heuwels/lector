import { db } from '../db';
import { resolveLanguage } from './active-language';
import { canRunLlmJob, createJobQueue, defaultLlmJobDeps, type LlmJobDeps } from './llm-jobs';
import { analyseComplexity, samplePassages } from './text-complexity';

export type ComplexityStatus = 'pending' | 'processing' | 'error';

interface QueuedCollection {
  userId: string;
  id: string;
  language: string;
}

/** Queues a rating after the text of a collection changed. Does nothing without an LLM. */
export function queueComplexity(
  userId: string,
  collectionId: string,
  deps: LlmJobDeps = defaultLlmJobDeps,
): boolean {
  if (!canRunLlmJob(userId, deps)) return false;
  const queued = db
    .prepare("UPDATE collections SET complexityStatus = 'pending' WHERE userId = ? AND id = ?")
    .run(userId, collectionId).changes;
  queue.pump();
  return queued > 0;
}

function setStatus(row: QueuedCollection, status: ComplexityStatus | null): void {
  db.prepare(
    `UPDATE collections SET complexityStatus = ?
      WHERE userId = ? AND id = ? AND complexityStatus = 'processing'`,
  ).run(status, row.userId, row.id);
}

/** Rates one claimed collection. A text change during the call queues it again. */
export async function processCollection(
  row: QueuedCollection,
  deps: LlmJobDeps = defaultLlmJobDeps,
): Promise<void> {
  db.prepare(
    "UPDATE collections SET complexityStatus = 'processing' WHERE userId = ? AND id = ?",
  ).run(row.userId, row.id);

  const lessons = db
    .prepare(
      'SELECT textContent FROM lessons WHERE userId = ? AND collectionId = ? ORDER BY sortOrder, id',
    )
    .all(row.userId, row.id) as { textContent: string }[];
  const passages = samplePassages(lessons.map((lesson) => lesson.textContent));
  if (passages.length === 0) return setStatus(row, null);

  const verdict = deps.engine.reserve(row.userId, 'llmRequestsPerMonth');
  if (!verdict.allowed) return setStatus(row, null);

  try {
    const provider = deps.providerForUser(row.userId, { byok: verdict.reservation.byok });
    const lang = resolveLanguage(row.language, row.userId);
    const complexity = await analyseComplexity(provider, row.userId, lang, passages);
    db.prepare(
      `UPDATE collections SET complexity = ?, complexityStatus = NULL
        WHERE userId = ? AND id = ? AND complexityStatus = 'processing'`,
    ).run(JSON.stringify(complexity), row.userId, row.id);
  } catch (error) {
    deps.engine.refund(verdict.reservation);
    console.error(`[complexity] collection ${row.id} failed:`, error);
    setStatus(row, 'error');
  }
}

/** Puts back the ratings that a restart stopped. */
export function resetStaleComplexity(): void {
  db.prepare(
    "UPDATE collections SET complexityStatus = 'pending' WHERE complexityStatus = 'processing'",
  ).run();
}

const queue = createJobQueue<QueuedCollection>({
  name: 'complexity',
  pending: (limit) =>
    db
      .prepare(
        `SELECT userId, id, language FROM collections
          WHERE complexityStatus = 'pending' ORDER BY createdAt, id LIMIT ?`,
      )
      .all(limit) as QueuedCollection[],
  run: (row) => processCollection(row),
  fail: (row) => setStatus(row, 'error'),
  resetStale: resetStaleComplexity,
});

export const startComplexityQueue = queue.start;
