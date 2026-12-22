import { db } from '../db';
import { resolveLanguage } from './active-language';
import { entitlements, type EntitlementsEngine } from './entitlements';
import { getProvider, isProviderConfigured, type LLMProvider } from './llm';
import type { ProviderAccessOptions } from './llm';
import { analyseComplexity, samplePassages } from './text-complexity';

export type ComplexityStatus = 'pending' | 'processing' | 'error';

interface QueuedCollection {
  userId: string;
  id: string;
  language: string;
}

export interface ComplexityDeps {
  engine: EntitlementsEngine;
  providerForUser: (userId: string, access: ProviderAccessOptions) => LLMProvider;
  isConfigured: (byok: boolean) => boolean;
}

const defaultDeps: ComplexityDeps = {
  engine: entitlements,
  providerForUser: getProvider,
  isConfigured: isProviderConfigured,
};

const MAX_CONCURRENT = 3;
const running = new Set<string>();
let started = false;

/** True when this account has an LLM and its plan has requests left. */
export function canAnalyseComplexity(userId: string, deps: ComplexityDeps = defaultDeps): boolean {
  const { byok } = deps.engine.resolveEntitlements(userId);
  return deps.isConfigured(byok) && deps.engine.checkLimit(userId, 'llmRequestsPerMonth').allowed;
}

/** Queues a rating after the text of a collection changed. Does nothing without an LLM. */
export function queueComplexity(
  userId: string,
  collectionId: string,
  deps: ComplexityDeps = defaultDeps,
): boolean {
  if (!canAnalyseComplexity(userId, deps)) return false;
  const queued = db
    .prepare("UPDATE collections SET complexityStatus = 'pending' WHERE userId = ? AND id = ?")
    .run(userId, collectionId).changes;
  pump();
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
  deps: ComplexityDeps = defaultDeps,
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

const runningKey = (row: QueuedCollection) => JSON.stringify([row.userId, row.id]);

function nextPending(): QueuedCollection | undefined {
  const rows = db
    .prepare(
      `SELECT userId, id, language FROM collections
        WHERE complexityStatus = 'pending' ORDER BY createdAt, id LIMIT ?`,
    )
    .all(MAX_CONCURRENT + 1) as QueuedCollection[];
  return rows.find((row) => !running.has(runningKey(row)));
}

function pump(): void {
  if (!started) return;
  while (running.size < MAX_CONCURRENT) {
    const row = nextPending();
    if (!row) return;
    const key = runningKey(row);
    running.add(key);
    void processCollection(row)
      .catch((error) => {
        console.error(`[complexity] collection ${row.id} failed:`, error);
        setStatus(row, 'error');
      })
      .finally(() => {
        running.delete(key);
        pump();
      });
  }
}

/** Puts back the ratings that a restart stopped. */
export function resetStaleComplexity(): void {
  db.prepare(
    "UPDATE collections SET complexityStatus = 'pending' WHERE complexityStatus = 'processing'",
  ).run();
}

/** Starts the queue. Call it in the API process only. */
export function startComplexityQueue(): void {
  if (started) return;
  started = true;
  try {
    resetStaleComplexity();
    pump();
  } catch (error) {
    // The API must start with a data folder that it cannot use, so that /health can report it.
    console.error('[complexity] queue start failed:', error);
  }
}
