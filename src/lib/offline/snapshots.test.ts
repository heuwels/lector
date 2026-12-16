import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeOfflineDbForTests } from './idb';
import { enqueue, listQueue } from './queue';
import {
  clearOtherTenantSnapshots,
  clearTenantOfflineData,
  deleteSnapshot,
  loadSnapshot,
  MAX_LESSON_SNAPSHOTS,
  patchKnownWordsSnapshot,
  saveSnapshot,
} from './snapshots';

beforeEach(async () => {
  await closeOfflineDbForTests();
  globalThis.indexedDB = new IDBFactory();
});

afterEach(async () => {
  vi.useRealTimers();
  await closeOfflineDbForTests();
});

describe('offline snapshots', () => {
  it('returns a saved copy only to the account that saved it', async () => {
    await saveSnapshot({ tenant: 'user-a', kind: 'lesson', id: 'l1' }, { title: 'A' });

    expect(await loadSnapshot({ tenant: 'user-a', kind: 'lesson', id: 'l1' })).toEqual({
      title: 'A',
    });
    expect(await loadSnapshot({ tenant: 'user-b', kind: 'lesson', id: 'l1' })).toBeUndefined();
  });

  it('keeps known-word maps apart per language', async () => {
    await saveSnapshot({ tenant: 'local', kind: 'known-words', id: 'af' }, { huis: 'known' });
    await saveSnapshot({ tenant: 'local', kind: 'known-words', id: 'nl' }, { huis: 'level1' });

    await patchKnownWordsSnapshot('local', 'af', { boom: 'level2' });

    expect(await loadSnapshot({ tenant: 'local', kind: 'known-words', id: 'af' })).toEqual({
      huis: 'known',
      boom: 'level2',
    });
    expect(await loadSnapshot({ tenant: 'local', kind: 'known-words', id: 'nl' })).toEqual({
      huis: 'level1',
    });
  });

  it('does not create a known-word map from a patch alone', async () => {
    await patchKnownWordsSnapshot('local', 'af', { boom: 'known' });
    expect(await loadSnapshot({ tenant: 'local', kind: 'known-words', id: 'af' })).toBeUndefined();
  });

  it('deletes one copy', async () => {
    const key = { tenant: 'local', kind: 'lesson', id: 'l1' } as const;
    await saveSnapshot(key, { title: 'A' });
    await deleteSnapshot(key);
    expect(await loadSnapshot(key)).toBeUndefined();
  });

  it('keeps only the most recent lessons', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    for (let i = 0; i <= MAX_LESSON_SNAPSHOTS; i += 1) {
      vi.setSystemTime(1_000 + i);
      await saveSnapshot({ tenant: 'local', kind: 'lesson', id: `l${i}` }, { i });
    }

    expect(await loadSnapshot({ tenant: 'local', kind: 'lesson', id: 'l0' })).toBeUndefined();
    expect(await loadSnapshot({ tenant: 'local', kind: 'lesson', id: 'l1' })).toEqual({ i: 1 });
    expect(
      await loadSnapshot({ tenant: 'local', kind: 'lesson', id: `l${MAX_LESSON_SNAPSHOTS}` }),
    ).toEqual({ i: MAX_LESSON_SNAPSHOTS });
  });

  it('clears every row of the signed-out account and nothing else', async () => {
    await saveSnapshot({ tenant: 'user-a', kind: 'lesson', id: 'l1' }, { title: 'A' });
    await saveSnapshot({ tenant: 'user-b', kind: 'lesson', id: 'l1' }, { title: 'B' });

    await clearTenantOfflineData('user-a');

    expect(await loadSnapshot({ tenant: 'user-a', kind: 'lesson', id: 'l1' })).toBeUndefined();
    expect(await loadSnapshot({ tenant: 'user-b', kind: 'lesson', id: 'l1' })).toEqual({
      title: 'B',
    });
  });

  it('drops the copies of other accounts but keeps their unsent changes', async () => {
    await saveSnapshot({ tenant: 'user-a', kind: 'lesson', id: 'l1' }, { title: 'A' });
    await saveSnapshot({ tenant: 'user-b', kind: 'lesson', id: 'l1' }, { title: 'B' });
    await enqueue('user-a', {
      type: 'vocab.state',
      language: 'af',
      id: 'v1',
      text: 'huis',
      state: 'known',
    });

    await clearOtherTenantSnapshots('user-b');

    expect(await loadSnapshot({ tenant: 'user-a', kind: 'lesson', id: 'l1' })).toBeUndefined();
    expect(await loadSnapshot({ tenant: 'user-b', kind: 'lesson', id: 'l1' })).toEqual({
      title: 'B',
    });
    expect(await listQueue('user-a')).toHaveLength(1);
  });
});
