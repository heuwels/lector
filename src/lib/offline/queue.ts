/**
 * Durable, per-account queue of word changes made without a connection.
 *
 * Items replay in `seq` order. A replay stops at the first item that may
 * succeed later (no network, 5xx, expired session), so a later change never
 * reaches the server before an earlier one. An item that the server refuses
 * for good (4xx) moves to `rejected` and stays on the device until the learner
 * dismisses it.
 *
 * An item that is older than the last change of the server row is `stale`.
 * The replay drops it, so a change from another device is not lost.
 */

import type { VocabEntry, WordState } from '@/types';
import { openOfflineDb, QUEUE_STORE, requestToPromise, transactionDone } from './idb';

export type QueuedOp =
  | {
      type: 'vocab.upsert';
      language: string;
      entry: VocabEntry;
    }
  | {
      type: 'vocab.state';
      language: string;
      id: string;
      /** Folded word key, the same key as the known-word map uses. */
      text: string;
      state: WordState;
    };

export type QueueItemStatus = 'pending' | 'rejected';

export interface QueueItem {
  seq: number;
  tenant: string;
  op: QueuedOp;
  createdAt: number;
  attempts: number;
  status: QueueItemStatus;
  lastError?: string;
  /**
   * An earlier item of this queue wrote the same word. The server time of the
   * row is then the time of that replay, not of a change on another device.
   */
  afterOwnWrite?: boolean;
}

/** `rowId` is the server row that the change went to, when it differs from the client id. */
export type SendOutcome =
  | { kind: 'done'; rowId?: string }
  | { kind: 'stale' }
  | { kind: 'retry'; reason: string }
  | { kind: 'reject'; reason: string };

export type QueueSender = (item: QueueItem) => Promise<SendOutcome>;

export interface FlushResult {
  sent: number;
  rejected: number;
  stale: number;
  /** Set when the replay stopped on an item that can succeed later. */
  retryReason?: string;
}

/** `enqueue` means a new item waits to be sent. `update` covers sends, rejects and deletes. */
export type QueueChange = 'enqueue' | 'update';
type Listener = (change: QueueChange) => void;
const listeners = new Set<Listener>();

export function subscribeQueue(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(change: QueueChange = 'update'): void {
  for (const listener of listeners) listener(change);
}

export async function enqueue(tenant: string, op: QueuedOp): Promise<QueueItem> {
  const db = await openOfflineDb();
  const tx = db.transaction(QUEUE_STORE, 'readwrite');
  const item: Omit<QueueItem, 'seq'> = {
    tenant,
    op,
    createdAt: Date.now(),
    attempts: 0,
    status: 'pending',
  };
  const seq = (await requestToPromise(tx.objectStore(QUEUE_STORE).add(item))) as number;
  await transactionDone(tx);
  notify('enqueue');
  return { ...item, seq };
}

export async function listQueue(tenant: string): Promise<QueueItem[]> {
  const db = await openOfflineDb();
  const tx = db.transaction(QUEUE_STORE, 'readonly');
  const items = (await requestToPromise(
    tx.objectStore(QUEUE_STORE).index('tenant').getAll(tenant),
  )) as QueueItem[];
  return items.sort((a, b) => a.seq - b.seq);
}

export async function pendingItems(tenant: string): Promise<QueueItem[]> {
  return (await listQueue(tenant)).filter((item) => item.status === 'pending');
}

export async function rejectedItems(tenant: string): Promise<QueueItem[]> {
  return (await listQueue(tenant)).filter((item) => item.status === 'rejected');
}

export async function discardRejected(tenant: string): Promise<void> {
  const rejected = await rejectedItems(tenant);
  if (rejected.length === 0) return;
  const db = await openOfflineDb();
  const tx = db.transaction(QUEUE_STORE, 'readwrite');
  for (const item of rejected) tx.objectStore(QUEUE_STORE).delete(item.seq);
  await transactionDone(tx);
  notify();
}

/** The word states that queued items will write, in queue order: the last change wins. */
export function pendingWordStates(items: QueueItem[], language: string): Map<string, WordState> {
  const states = new Map<string, WordState>();
  for (const item of items) {
    if (item.status !== 'pending' || item.op.language !== language) continue;
    if (item.op.type === 'vocab.upsert') states.set(item.op.entry.text, item.op.entry.state);
    else states.set(item.op.text, item.op.state);
  }
  return states;
}

async function updateItem(item: QueueItem): Promise<void> {
  const db = await openOfflineDb();
  const tx = db.transaction(QUEUE_STORE, 'readwrite');
  tx.objectStore(QUEUE_STORE).put(item);
  await transactionDone(tx);
}

async function deleteItem(seq: number): Promise<void> {
  const db = await openOfflineDb();
  const tx = db.transaction(QUEUE_STORE, 'readwrite');
  tx.objectStore(QUEUE_STORE).delete(seq);
  await transactionDone(tx);
}

function wordOf(op: QueuedOp): string {
  return op.type === 'vocab.upsert' ? op.entry.text : op.text;
}

function rowIdOf(op: QueuedOp): string {
  return op.type === 'vocab.upsert' ? op.entry.id : op.id;
}

function withRowId(op: QueuedOp, rowId: string): QueuedOp {
  return op.type === 'vocab.upsert'
    ? { ...op, entry: { ...op.entry, id: rowId } }
    : { ...op, id: rowId };
}

/**
 * After a write, point later items of the same word at the server row, and
 * mark them so that the time of this write does not make them stale.
 */
async function updateFollowers(tenant: string, sent: QueueItem, rowId: string): Promise<void> {
  const clientId = rowIdOf(sent.op);
  const followers = (await pendingItems(tenant)).filter(
    (item) =>
      item.seq > sent.seq &&
      item.op.language === sent.op.language &&
      wordOf(item.op) === wordOf(sent.op),
  );
  for (const item of followers) {
    const op = rowIdOf(item.op) === clientId ? withRowId(item.op, rowId) : item.op;
    await updateItem({ ...item, op, afterOwnWrite: true });
  }
}

async function runFlush(tenant: string, send: QueueSender): Promise<FlushResult> {
  const result: FlushResult = { sent: 0, rejected: 0, stale: 0 };
  let lastSeq = 0;
  for (;;) {
    // Read again on each step: a write can change the later items.
    const item = (await pendingItems(tenant)).find((candidate) => candidate.seq > lastSeq);
    if (!item) break;
    lastSeq = item.seq;

    let outcome: SendOutcome;
    try {
      outcome = await send(item);
    } catch (error) {
      outcome = { kind: 'retry', reason: error instanceof Error ? error.message : String(error) };
    }

    if (outcome.kind === 'done') {
      await updateFollowers(tenant, item, outcome.rowId ?? rowIdOf(item.op));
      await deleteItem(item.seq);
      result.sent += 1;
      notify();
      continue;
    }
    if (outcome.kind === 'stale') {
      await deleteItem(item.seq);
      result.stale += 1;
      notify();
      continue;
    }
    if (outcome.kind === 'reject') {
      await updateItem({
        ...item,
        attempts: item.attempts + 1,
        status: 'rejected',
        lastError: outcome.reason,
      });
      result.rejected += 1;
      notify();
      continue;
    }
    await updateItem({ ...item, attempts: item.attempts + 1, lastError: outcome.reason });
    result.retryReason = outcome.reason;
    break;
  }
  return result;
}

const inFlight = new Map<string, Promise<FlushResult>>();

async function runLocked(tenant: string, send: QueueSender): Promise<FlushResult> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks) return runFlush(tenant, send);
  return locks.request(`lector-offline-queue:${tenant}`, () => runFlush(tenant, send));
}

/**
 * Send the tenant's pending items in order. Calls that overlap share one run
 * in this tab, and a Web Lock keeps two tabs from sending the same item.
 */
export function flushQueue(tenant: string, send: QueueSender): Promise<FlushResult> {
  const running = inFlight.get(tenant);
  if (running) return running;

  const tracked = runLocked(tenant, send).finally(() => inFlight.delete(tenant));
  inFlight.set(tenant, tracked);
  return tracked;
}

export interface ResponseFacts {
  status: number;
  networkFailure: boolean;
  planLimit: boolean;
}

/**
 * 401 and 402 wait for the learner to sign in or pay, so they retry. A plan
 * limit 429 does not clear by itself, so it rejects like any other 4xx.
 */
export function classifyResponse(facts: ResponseFacts): SendOutcome {
  if (facts.networkFailure) return { kind: 'retry', reason: 'network' };
  if (facts.status >= 200 && facts.status < 300) return { kind: 'done' };
  if (facts.status === 401) return { kind: 'retry', reason: 'auth' };
  if (facts.status === 402) return { kind: 'retry', reason: 'subscription' };
  if (facts.status === 429 && !facts.planLimit) return { kind: 'retry', reason: 'rate limit' };
  if (facts.status === 408 || facts.status >= 500)
    return { kind: 'retry', reason: `HTTP ${facts.status}` };
  return { kind: 'reject', reason: facts.planLimit ? 'plan limit' : `HTTP ${facts.status}` };
}
