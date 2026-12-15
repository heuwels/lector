import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VocabEntry } from '@/types';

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
import { pendingItems } from './offline/queue';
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

describe('sendQueuedOp', () => {
  const op = {
    type: 'vocab.upsert' as const,
    language: 'af',
    entry: vocabEntry('huis'),
  };

  it('creates the row when the server has none', async () => {
    apiFetch
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({ id: 'new-huis' }));

    expect(await sendQueuedOp(op)).toEqual({ kind: 'done' });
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
      .mockResolvedValueOnce(jsonResponse([{ id: 'server-row', text: 'huis' }]))
      .mockResolvedValueOnce(jsonResponse({ success: true }));

    expect(await sendQueuedOp(op)).toEqual({ kind: 'done' });
    expect(apiFetch.mock.calls[1][0]).toBe('/api/vocab/server-row');
    expect(apiFetch.mock.calls[1][1]).toMatchObject({ method: 'PUT' });
    expect(JSON.parse(apiFetch.mock.calls[1][1].body)).toEqual({ state: 'known' });
  });

  it('retries when the lookup cannot reach the API', async () => {
    apiFetch.mockResolvedValueOnce(networkFailure());
    expect(await sendQueuedOp(op)).toEqual({ kind: 'retry', reason: 'network' });
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it('retries an expired session and rejects a refused change', async () => {
    apiFetch.mockResolvedValueOnce(jsonResponse({ error: 'Unauthorized' }, 401));
    expect((await sendQueuedOp(op)).kind).toBe('retry');

    apiFetch.mockResolvedValueOnce(jsonResponse([])).mockResolvedValueOnce(jsonResponse({}, 400));
    expect(await sendQueuedOp(op)).toEqual({ kind: 'reject', reason: 'HTTP 400' });
  });

  it('rejects a plan limit instead of retrying it for ever', async () => {
    apiFetch
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({ error: 'plan_limit' }, 429));
    expect(await sendQueuedOp(op)).toEqual({ kind: 'reject', reason: 'plan limit' });
  });

  it('sends a state change to the row id', async () => {
    apiFetch.mockResolvedValueOnce(jsonResponse({ success: true }));
    const outcome = await sendQueuedOp({
      type: 'vocab.state',
      language: 'af',
      id: 'v1',
      text: 'huis',
      state: 'level3',
    });
    expect(outcome).toEqual({ kind: 'done' });
    expect(apiFetch).toHaveBeenCalledWith(
      '/api/vocab/v1',
      expect.objectContaining({ method: 'PUT' }),
    );
  });
});
