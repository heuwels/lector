import { afterEach, describe, expect, it, vi } from 'vitest';
import { readVocabGrowthRange, saveVocabGrowthRange } from './vocab-growth-range';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('vocabulary growth range', () => {
  it.each([30, 90, 365, null] as const)('round-trips the %s range', (range) => {
    const items = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
    });

    saveVocabGrowthRange(range);

    expect(readVocabGrowthRange()).toBe(range);
  });

  it.each([null, '', 'abc', '31', '90days'])('defaults to one year for %j', (stored) => {
    vi.stubGlobal('localStorage', { getItem: () => stored });

    expect(readVocabGrowthRange()).toBe(365);
  });

  it('keeps the default readable when browser storage is blocked', () => {
    const deny = () => {
      throw new DOMException('Storage blocked', 'SecurityError');
    };
    vi.stubGlobal('localStorage', { getItem: deny, setItem: deny });

    expect(readVocabGrowthRange()).toBe(365);
    expect(() => saveVocabGrowthRange(30)).not.toThrow();
  });
});
