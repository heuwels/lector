import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeOfflineDbForTests } from './idb';
import { enqueue, pendingItems, type SendOutcome } from './queue';
import { setVerifiedTenant } from './session';
import { FIRST_RETRY_DELAY_MS, startOfflineSync } from './sync';

const op = {
  type: 'vocab.state' as const,
  language: 'af',
  id: 'v1',
  text: 'huis',
  state: 'known' as const,
};

let stop: (() => void) | undefined;

beforeEach(async () => {
  await closeOfflineDbForTests();
  globalThis.indexedDB = new IDBFactory();
  setVerifiedTenant(null);
});

afterEach(async () => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
  await closeOfflineDbForTests();
});

describe('startOfflineSync', () => {
  it('sends nothing until the server confirms the account', async () => {
    await enqueue('user-a', op);
    const send = vi.fn(async (): Promise<SendOutcome> => ({ kind: 'done' }));
    stop = startOfflineSync(send);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(send).not.toHaveBeenCalled();
  });

  it('sends a new change at once and retries a failure after a delay', async () => {
    setVerifiedTenant('local');
    const send = vi
      .fn<() => Promise<SendOutcome>>()
      .mockResolvedValueOnce({ kind: 'retry', reason: 'network' })
      .mockResolvedValue({ kind: 'done' });
    stop = startOfflineSync(send);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await enqueue('local', op);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(await pendingItems('local')).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(FIRST_RETRY_DELAY_MS);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    await vi.waitFor(async () => expect(await pendingItems('local')).toEqual([]));
  });
});
