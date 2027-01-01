import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VocabEntry } from '@/types';
import type { QueueItem, QueuedOp } from './offline/queue';

const { apiFetch } = vi.hoisted(() => ({ apiFetch: vi.fn() }));

vi.mock('./api-base', () => ({ apiFetch }));
vi.mock('./language-cache', () => ({
  activeTenantId: () => 'local',
  readLanguageCache: () => 'af',
}));

import {
  getKnownWordsMap,
  getLesson,
  getVocabByText,
  OfflineDataError,
  saveVocab,
  sendQueuedOp,
  updateVocabState,
} from './data-layer';
import { closeOfflineDbForTests } from './offline/idb';
import { enqueue, flushQueue, pendingItems } from './offline/queue';
import { loadSnapshot } from './offline/snapshots';
import { NETWORK_FAILURE_HEADER } from './offline/status';
import { clearQueryCache } from './query-cache';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function networkFailure() {
  return new Response('{}', { status: 502, headers: { [NETWORK_FAILURE_HEADER]: '1' } });
}

function vocabEntry(text: string, state: VocabEntry['state'] = 'known'): VocabEntry {
  return {
    id: `new-${text}`,
    text,
    type: 'word',
    sentence: 'Die huis is groot.',
    translation: '',
    state,
    stateUpdatedAt: new Date(),
    reviewCount: 0,
    bookId: 'lesson-1',
    createdAt: new Date(),
    pushedToAnki: false,
  };
}

beforeEach(async () => {
  apiFetch.mockReset();
  clearQueryCache();
  await closeOfflineDbForTests();
  globalThis.indexedDB = new IDBFactory();
});

afterEach(async () => {
  await closeOfflineDbForTests();
});

describe('lessons without a connection', () => {
  it('serves an opened lesson from the device', async () => {
    const lesson = { id: 'lesson-1', title: 'Hoofstuk 1', textContent: 'Die huis.' };
    apiFetch.mockResolvedValueOnce(jsonResponse(lesson));
    await getLesson('lesson-1');
    await vi.waitFor(async () =>
      expect(await loadSnapshot({ tenant: 'local', kind: 'lesson', id: 'lesson-1' })).toEqual(
        lesson,
      ),
    );

    apiFetch.mockResolvedValueOnce(networkFailure());
    expect(await getLesson('lesson-1')).toEqual(lesson);
  });

  it('says so when a lesson was never opened on this device', async () => {
    apiFetch.mockResolvedValueOnce(networkFailure());
    await expect(getLesson('lesson-9')).rejects.toBeInstanceOf(OfflineDataError);
  });

  it('still reports a missing lesson as not found when online', async () => {
    apiFetch.mockResolvedValueOnce(jsonResponse({ error: 'Not found' }, 404));
    expect(await getLesson('lesson-9')).toBeUndefined();
  });
});

describe('known-word map without a connection', () => {
  it('serves the saved map with queued changes on top', async () => {
    apiFetch.mockResolvedValueOnce(jsonResponse({ huis: 'level1', boom: 'known' }));
    await getKnownWordsMap();
    await vi.waitFor(async () =>
      expect(await loadSnapshot({ tenant: 'local', kind: 'known-words', id: 'af' })).toBeDefined(),
    );

    apiFetch.mockResolvedValueOnce(networkFailure());
    expect(await saveVocab(vocabEntry('huis'), { queueOffline: true })).toBe('new-huis');

    apiFetch.mockResolvedValueOnce(networkFailure());
    const map = await getKnownWordsMap();
    expect(map.get('huis')).toBe('known');
    expect(map.get('boom')).toBe('known');
  });

  it('returns an empty map when nothing is saved', async () => {
    apiFetch.mockResolvedValueOnce(networkFailure());
    expect((await getKnownWordsMap()).size).toBe(0);
  });

  it.each([
    ['the API is out of reach', networkFailure],
    ['the API answers 500', () => jsonResponse({ error: 'Database is locked' }, 500)],
  ])('refuses the saved map for a caller that needs the server when %s', async (_case, answer) => {
    apiFetch.mockResolvedValueOnce(jsonResponse({ boom: 'known' }));
    await getKnownWordsMap();
    await vi.waitFor(async () =>
      expect(await loadSnapshot({ tenant: 'local', kind: 'known-words', id: 'af' })).toBeDefined(),
    );

    apiFetch.mockResolvedValueOnce(answer());
    await expect(getKnownWordsMap({ requireServer: true })).rejects.toThrow();
  });

  it('puts queued changes on top of the server map', async () => {
    apiFetch.mockResolvedValueOnce(networkFailure());
    await saveVocab(vocabEntry('huis'), { queueOffline: true });

    apiFetch.mockResolvedValueOnce(jsonResponse({ huis: 'level1', boom: 'known' }));
    const map = await getKnownWordsMap({ requireServer: true });
    expect([map.get('huis'), map.get('boom')]).toEqual(['known', 'known']);
  });
});

describe('word changes without a connection', () => {
  it('does not keep a failed lookup as "no entry"', async () => {
    apiFetch.mockResolvedValueOnce(networkFailure());
    expect(await getVocabByText('huis')).toBeUndefined();

    apiFetch.mockResolvedValueOnce(jsonResponse([{ id: 'v1', text: 'huis' }]));
    expect((await getVocabByText('huis'))?.id).toBe('v1');
  });

  it('queues a change when the API is out of reach', async () => {
    apiFetch.mockResolvedValueOnce(networkFailure());
    expect(await saveVocab(vocabEntry('huis'), { queueOffline: true })).toBe('new-huis');

    const items = await pendingItems('local');
    expect(items).toHaveLength(1);
    expect(items[0].op).toMatchObject({
      type: 'vocab.upsert',
      language: 'af',
      entry: { text: 'huis' },
    });
  });

  it('does not queue without the option', async () => {
    apiFetch.mockResolvedValueOnce(networkFailure());
    expect(await saveVocab(vocabEntry('huis'))).toBeNull();
    expect(await pendingItems('local')).toEqual([]);
  });

  it('does not queue a server error, so the reader rolls back as before', async () => {
    apiFetch.mockResolvedValueOnce(jsonResponse({}, 503));
    expect(await saveVocab(vocabEntry('huis'), { queueOffline: true })).toBeNull();
    expect(await pendingItems('local')).toEqual([]);
  });

  it('queues behind older changes, even when online, to keep the order', async () => {
    apiFetch.mockResolvedValueOnce(networkFailure());
    await saveVocab(vocabEntry('huis', 'level1'), { queueOffline: true });

    expect(await updateVocabState('new-huis', 'known', { queueOffline: true, text: 'huis' })).toBe(
      true,
    );

    expect(apiFetch).toHaveBeenCalledTimes(1);
    const items = await pendingItems('local');
    expect(items.map((i) => i.op.type)).toEqual(['vocab.upsert', 'vocab.state']);
  });
});

function item(op: QueuedOp, extra: Partial<QueueItem> = {}): QueueItem {
  return {
    seq: 1,
    tenant: 'local',
    op,
    createdAt: Date.parse('2026-12-01T10:00:00Z'),
    attempts: 0,
    status: 'pending',
    ...extra,
  };
}

const MONDAY = '2026-11-30T10:00:00.000Z';
const WEDNESDAY = '2026-12-02T10:00:00.000Z';

describe('sendQueuedOp', () => {
  const op: QueuedOp = {
    type: 'vocab.upsert',
    language: 'af',
    entry: vocabEntry('huis'),
  };
  const stateOp: QueuedOp = {
    type: 'vocab.state',
    language: 'af',
    id: 'v1',
    text: 'huis',
    state: 'level3',
  };

  it('creates the row when the server has none', async () => {
    apiFetch
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({ id: 'new-huis' }));

    expect(await sendQueuedOp(item(op))).toEqual({ kind: 'done', rowId: 'new-huis' });
    expect(apiFetch.mock.calls[0][0]).toBe('/api/vocab?language=af&text=huis');
    expect(apiFetch.mock.calls[1][0]).toBe('/api/vocab');
    expect(JSON.parse(apiFetch.mock.calls[1][1].body)).toMatchObject({
      id: 'new-huis',
      language: 'af',
      state: 'known',
    });
  });

  it('updates the row that the server already has, so no duplicate appears', async () => {
    apiFetch
      .mockResolvedValueOnce(
        jsonResponse([{ id: 'server-row', text: 'huis', stateUpdatedAt: MONDAY }]),
      )
      .mockResolvedValueOnce(jsonResponse({ success: true }));

    expect(await sendQueuedOp(item(op))).toEqual({ kind: 'done', rowId: 'server-row' });
    expect(apiFetch.mock.calls[1][0]).toBe('/api/vocab/server-row');
    expect(apiFetch.mock.calls[1][1]).toMatchObject({ method: 'PUT' });
    expect(JSON.parse(apiFetch.mock.calls[1][1].body)).toEqual({ state: 'known' });
  });

  it('drops a new word when the server row changed after it', async () => {
    apiFetch.mockResolvedValueOnce(
      jsonResponse([{ id: 'server-row', text: 'huis', stateUpdatedAt: WEDNESDAY }]),
    );
    expect(await sendQueuedOp(item(op))).toEqual({ kind: 'stale' });
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it('drops a state change when the server row changed after it', async () => {
    apiFetch.mockResolvedValueOnce(jsonResponse({ id: 'v1', stateUpdatedAt: WEDNESDAY }));
    expect(await sendQueuedOp(item(stateOp))).toEqual({ kind: 'stale' });
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it('sends a state change when the server row is older', async () => {
    apiFetch
      .mockResolvedValueOnce(jsonResponse({ id: 'v1', stateUpdatedAt: MONDAY }))
      .mockResolvedValueOnce(jsonResponse({ success: true }));
    expect(await sendQueuedOp(item(stateOp))).toEqual({ kind: 'done', rowId: 'v1' });
    expect(apiFetch).toHaveBeenLastCalledWith(
      '/api/vocab/v1',
      expect.objectContaining({ method: 'PUT', body: JSON.stringify({ state: 'level3' }) }),
    );
  });

  it('does not compare with a time that this queue wrote', async () => {
    apiFetch.mockResolvedValueOnce(jsonResponse({ success: true }));
    expect(await sendQueuedOp(item(stateOp, { afterOwnWrite: true }))).toEqual({
      kind: 'done',
      rowId: 'v1',
    });
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it('rejects a state change for a row that is gone', async () => {
    apiFetch.mockResolvedValueOnce(jsonResponse({ error: 'Vocab not found' }, 404));
    expect(await sendQueuedOp(item(stateOp))).toEqual({ kind: 'reject', reason: 'HTTP 404' });
  });

  it('retries when the lookup cannot reach the API', async () => {
    apiFetch.mockResolvedValueOnce(networkFailure());
    expect(await sendQueuedOp(item(op))).toEqual({ kind: 'retry', reason: 'network' });
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it('retries an expired session and rejects a refused change', async () => {
    apiFetch.mockResolvedValueOnce(jsonResponse({ error: 'Unauthorized' }, 401));
    expect((await sendQueuedOp(item(op))).kind).toBe('retry');

    apiFetch.mockResolvedValueOnce(jsonResponse([])).mockResolvedValueOnce(jsonResponse({}, 400));
    expect(await sendQueuedOp(item(op))).toEqual({ kind: 'reject', reason: 'HTTP 400' });
  });

  it('rejects a plan limit instead of retrying it for ever', async () => {
    apiFetch
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({ error: 'plan_limit' }, 429));
    expect(await sendQueuedOp(item(op))).toEqual({ kind: 'reject', reason: 'plan limit' });
  });
});

/** A tiny stand-in for the vocab routes: GET by text, GET /:id, POST, and PUT /:id. */
function fakeVocabServer(
  rows: { id: string; text: string; state: string; stateUpdatedAt: string }[],
) {
  // The replay runs a day after the offline changes, so each server write is newer than them.
  let clock = Date.now() + 86_400_000;
  const now = () => new Date((clock += 1000)).toISOString();
  apiFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    const url = new URL(path, 'http://api.test');
    const method = init?.method ?? 'GET';
    const byId = url.pathname.match(/^\/api\/vocab\/([^/]+)$/);
    if (method === 'GET' && url.pathname === '/api/vocab') {
      return jsonResponse(rows.filter((r) => r.text === url.searchParams.get('text')));
    }
    if (method === 'GET' && byId) {
      const row = rows.find((r) => r.id === byId[1]);
      return row ? jsonResponse(row) : jsonResponse({ error: 'Vocab not found' }, 404);
    }
    if (method === 'POST' && url.pathname === '/api/vocab') {
      const body = JSON.parse(String(init?.body));
      const row = rows.find((r) => r.id === body.id);
      if (row) Object.assign(row, { state: body.state, stateUpdatedAt: now() });
      else rows.push({ id: body.id, text: body.text, state: body.state, stateUpdatedAt: now() });
      return jsonResponse({ id: body.id });
    }
    if (method === 'PUT' && byId) {
      const row = rows.find((r) => r.id === byId[1]);
      if (!row) return jsonResponse({ error: 'Vocab not found' }, 404);
      Object.assign(row, { state: JSON.parse(String(init?.body)).state, stateUpdatedAt: now() });
      return jsonResponse({ success: true });
    }
    return jsonResponse({ error: 'unexpected' }, 500);
  });
}

describe('replay against the vocab routes', () => {
  it('sends a later change of a new word to the server row that already had that word', async () => {
    const rows = [{ id: 'server-row', text: 'huis', state: 'level1', stateUpdatedAt: MONDAY }];
    fakeVocabServer(rows);
    await enqueue('local', {
      type: 'vocab.upsert',
      language: 'af',
      entry: vocabEntry('huis', 'level2'),
    });
    await enqueue('local', {
      type: 'vocab.state',
      language: 'af',
      id: 'new-huis',
      text: 'huis',
      state: 'known',
    });

    const result = await flushQueue('local', sendQueuedOp);

    expect(result).toEqual({ sent: 2, rejected: 0, stale: 0 });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'server-row', state: 'known' });
    expect(apiFetch.mock.calls.map(([path, init]) => `${init?.method ?? 'GET'} ${path}`)).toEqual([
      'GET /api/vocab?language=af&text=huis',
      'PUT /api/vocab/server-row',
      'PUT /api/vocab/server-row',
    ]);
  });

  it('keeps every change of a word that the queue created itself', async () => {
    const rows: { id: string; text: string; state: string; stateUpdatedAt: string }[] = [];
    fakeVocabServer(rows);
    await enqueue('local', {
      type: 'vocab.upsert',
      language: 'af',
      entry: vocabEntry('huis', 'known'),
    });
    await enqueue('local', {
      type: 'vocab.upsert',
      language: 'af',
      entry: { ...vocabEntry('huis', 'ignored'), id: 'second-client-id' },
    });

    const result = await flushQueue('local', sendQueuedOp);

    expect(result).toEqual({ sent: 2, rejected: 0, stale: 0 });
    expect(rows).toEqual([expect.objectContaining({ id: 'new-huis', state: 'ignored' })]);
  });

  it('does not let an old offline change replace a newer change from another device', async () => {
    const rows = [
      {
        id: 'server-row',
        text: 'huis',
        state: 'known',
        stateUpdatedAt: '2099-01-01T00:00:00.000Z',
      },
    ];
    fakeVocabServer(rows);
    await enqueue('local', {
      type: 'vocab.upsert',
      language: 'af',
      entry: vocabEntry('huis', 'level1'),
    });

    const result = await flushQueue('local', sendQueuedOp);

    expect(result).toEqual({ sent: 0, rejected: 0, stale: 1 });
    expect(rows[0].state).toBe('known');
    expect(await pendingItems('local')).toEqual([]);
  });
});
