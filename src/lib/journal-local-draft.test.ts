import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearLocalDrafts,
  listLocalDrafts,
  removeLocalDraft,
  writeLocalDraft,
  type LocalDraft,
} from './journal-local-draft';

class MemoryStorage {
  private data = new Map<string, string>();
  get length() {
    return this.data.size;
  }
  key(i: number) {
    return [...this.data.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

const draft = (page: string, savedAt: number, text = 'teks'): LocalDraft => ({
  page,
  entryId: null,
  language: 'af',
  text,
  title: '',
  baseUpdatedAt: null,
  savedAt,
});

beforeEach(() => {
  (globalThis as unknown as { window: unknown }).window = { localStorage: new MemoryStorage() };
});

afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

describe('journal device copies', () => {
  it('keeps copies per tenant and lists the newest first', () => {
    writeLocalDraft('u1', draft('a', 1));
    writeLocalDraft('u1', draft('b', 2));
    writeLocalDraft('u2', draft('c', 3));
    expect(listLocalDrafts('u1').map((d) => d.page)).toEqual(['b', 'a']);
    expect(listLocalDrafts('u2').map((d) => d.page)).toEqual(['c']);
  });

  it('replaces the copy of a page, and removes it on demand', () => {
    writeLocalDraft('u1', draft('a', 1, 'een'));
    writeLocalDraft('u1', draft('a', 2, 'een twee'));
    expect(listLocalDrafts('u1')).toHaveLength(1);
    expect(listLocalDrafts('u1')[0].text).toBe('een twee');
    removeLocalDraft('u1', 'a');
    expect(listLocalDrafts('u1')).toEqual([]);
  });

  it('sign-out clears one tenant and leaves the others', () => {
    writeLocalDraft('u1', draft('a', 1));
    writeLocalDraft('u2', draft('b', 1));
    clearLocalDrafts('u1');
    expect(listLocalDrafts('u1')).toEqual([]);
    expect(listLocalDrafts('u2')).toHaveLength(1);
  });

  it('works with no storage at all (private mode, server render)', () => {
    delete (globalThis as unknown as { window?: unknown }).window;
    expect(writeLocalDraft('u1', draft('a', 1))).toBe(false);
    expect(listLocalDrafts('u1')).toEqual([]);
    expect(() => clearLocalDrafts('u1')).not.toThrow();
  });
});
