import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VocabEntry, WordState } from '@/types';
import { closeOfflineDbForTests } from './idb';
import {
  classifyResponse,
  discardRejected,
  enqueue,
  flushQueue,
  listQueue,
  pendingItems,
  pendingWordStates,
  rejectedItems,
  subscribeQueue,
  type QueuedOp,
  type SendOutcome,
} from './queue';
import { clearTenantOfflineData } from './snapshots';

function entry(text: string, state: WordState = 'known'): VocabEntry {
  return {
    id: `id-${text}`,
    text,
    type: 'word',
    sentence: '',
    translation: '',
    state,
    stateUpdatedAt: new Date('2026-01-01T00:00:00Z'),
    reviewCount: 0,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    pushedToAnki: false,
  };
}

function upsert(text: string, state: WordState = 'known', language = 'af'): QueuedOp {
  return { type: 'vocab.upsert', language, entry: entry(text, state) };
}

function textOf(op: QueuedOp): string {
  return op.type === 'vocab.upsert' ? op.entry.text : op.text;
}

const done: SendOutcome = { kind: 'done' };

beforeEach(async () => {
  await closeOfflineDbForTests();
  globalThis.indexedDB = new IDBFactory();
});

afterEach(async () => {
  await closeOfflineDbForTests();
});

describe('offline queue', () => {
  it('replays items in the order they were queued', async () => {
    await enqueue('local', upsert('een'));
    await enqueue('local', upsert('twee'));
    await enqueue('local', {
      type: 'vocab.state',
      language: 'af',
      id: 'x',
      text: 'drie',
      state: 'level2',
    });

    const sent: string[] = [];
    const result = await flushQueue('local', async ({ op }) => {
      sent.push(textOf(op));
      return done;
    });

    expect(sent).toEqual(['een', 'twee', 'drie']);
    expect(result).toEqual({ sent: 3, rejected: 0, stale: 0 });
    expect(await listQueue('local')).toEqual([]);
  });

  it('keeps items across a new database connection', async () => {
    await enqueue('local', upsert('huis'));
    await closeOfflineDbForTests();

    const items = await pendingItems('local');
    expect(items).toHaveLength(1);
    expect(items[0].op).toMatchObject({ type: 'vocab.upsert', entry: { text: 'huis' } });
    expect(items[0].op.type === 'vocab.upsert' && items[0].op.entry.createdAt).toBeInstanceOf(Date);
  });

  it('stops at a retryable failure and keeps later items behind it', async () => {
    await enqueue('local', upsert('een'));
    await enqueue('local', upsert('twee'));

    const send = vi.fn(async (): Promise<SendOutcome> => ({ kind: 'retry', reason: 'network' }));
    const result = await flushQueue('local', send);

    expect(send).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ sent: 0, rejected: 0, stale: 0, retryReason: 'network' });
    const items = await pendingItems('local');
    expect(items.map((i) => textOf(i.op))).toEqual(['een', 'twee']);
    expect(items[0]).toMatchObject({ attempts: 1, lastError: 'network' });
    expect(items[1].attempts).toBe(0);
  });

  it('sends the rest after the connection returns', async () => {
    await enqueue('local', upsert('een'));
    await enqueue('local', upsert('twee'));
    await flushQueue('local', async () => ({ kind: 'retry', reason: 'network' }));

    const sent: string[] = [];
    const result = await flushQueue('local', async ({ op }) => {
      sent.push(textOf(op));
      return done;
    });

    expect(sent).toEqual(['een', 'twee']);
    expect(result.sent).toBe(2);
    expect(await listQueue('local')).toEqual([]);
  });

  it('treats a thrown send as retryable, so the item stays', async () => {
    await enqueue('local', upsert('een'));
    const result = await flushQueue('local', async () => {
      throw new Error('boom');
    });
    expect(result.retryReason).toBe('boom');
    expect(await pendingItems('local')).toHaveLength(1);
  });

  it('moves a refused item aside, keeps it, and goes on with the next one', async () => {
    await enqueue('local', upsert('slegte'));
    await enqueue('local', upsert('goeie'));

    const sent: string[] = [];
    const result = await flushQueue('local', async ({ op }) => {
      sent.push(textOf(op));
      return textOf(op) === 'slegte' ? { kind: 'reject', reason: 'HTTP 400' } : done;
    });

    expect(sent).toEqual(['slegte', 'goeie']);
    expect(result).toEqual({ sent: 1, rejected: 1, stale: 0 });
    expect(await pendingItems('local')).toEqual([]);
    const rejected = await rejectedItems('local');
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatchObject({ status: 'rejected', lastError: 'HTTP 400' });

    const again = vi.fn(async () => done);
    await flushQueue('local', again);
    expect(again).not.toHaveBeenCalled();

    await discardRejected('local');
    expect(await listQueue('local')).toEqual([]);
  });

  it('never sends or lists the items of another account', async () => {
    await enqueue('user-a', upsert('alfa'));
    await enqueue('user-b', upsert('bravo'));

    const sent: string[] = [];
    await flushQueue('user-b', async ({ op }) => {
      sent.push(textOf(op));
      return done;
    });

    expect(sent).toEqual(['bravo']);
    expect((await pendingItems('user-a')).map((i) => textOf(i.op))).toEqual(['alfa']);
    expect(await pendingItems('user-b')).toEqual([]);
  });

  it('clears only the signed-out account', async () => {
    await enqueue('user-a', upsert('alfa'));
    await enqueue('user-b', upsert('bravo'));

    await clearTenantOfflineData('user-a');

    expect(await listQueue('user-a')).toEqual([]);
    expect(await listQueue('user-b')).toHaveLength(1);
  });

  it('shares one run between overlapping flushes', async () => {
    await enqueue('local', upsert('een'));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const send = vi.fn(async () => {
      await gate;
      return done;
    });

    const first = flushQueue('local', send);
    const second = flushQueue('local', send);
    release();

    expect(await first).toEqual(await second);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('tells listeners when an item is queued', async () => {
    const changes: string[] = [];
    const unsubscribe = subscribeQueue((change) => changes.push(change));
    await enqueue('local', upsert('een'));
    await flushQueue('local', async () => done);
    unsubscribe();
    expect(changes).toEqual(['enqueue', 'update']);
  });
});

describe('pendingWordStates', () => {
  it('applies queued states for one language, last change wins', async () => {
    await enqueue('local', upsert('huis', 'level1'));
    await enqueue('local', {
      type: 'vocab.state',
      language: 'af',
      id: 'x',
      text: 'huis',
      state: 'known',
    });
    await enqueue('local', upsert('maison', 'known', 'fr'));

    const states = pendingWordStates(await listQueue('local'), 'af');
    expect([...states]).toEqual([['huis', 'known']]);
  });

  it('ignores refused items', async () => {
    await enqueue('local', upsert('huis'));
    await flushQueue('local', async () => ({ kind: 'reject', reason: 'HTTP 400' }));
    expect(pendingWordStates(await listQueue('local'), 'af').size).toBe(0);
  });
});

describe('classifyResponse', () => {
  const facts = (status: number, extra: { networkFailure?: boolean; planLimit?: boolean } = {}) =>
    classifyResponse({ status, networkFailure: false, planLimit: false, ...extra });

  it('retries what can succeed later', () => {
    expect(facts(502, { networkFailure: true })).toEqual({ kind: 'retry', reason: 'network' });
    expect(facts(401).kind).toBe('retry');
    expect(facts(402).kind).toBe('retry');
    expect(facts(408).kind).toBe('retry');
    expect(facts(429).kind).toBe('retry');
    expect(facts(500).kind).toBe('retry');
    expect(facts(503).kind).toBe('retry');
  });

  it('rejects what the server refuses for good', () => {
    expect(facts(400)).toEqual({ kind: 'reject', reason: 'HTTP 400' });
    expect(facts(404).kind).toBe('reject');
    expect(facts(429, { planLimit: true })).toEqual({ kind: 'reject', reason: 'plan limit' });
  });

  it('accepts 2xx', () => {
    expect(facts(200)).toEqual({ kind: 'done' });
    expect(facts(204)).toEqual({ kind: 'done' });
  });
});
