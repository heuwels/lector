import { describe, expect, it } from 'vitest';
import { isRatingInProgress, passageRange } from './text-complexity';

describe('passageRange', () => {
  it('orders the levels by difficulty, not by position in the text', () => {
    expect(passageRange(['B2', 'A2', 'C1'])).toEqual({ lowest: 'A2', highest: 'C1' });
  });

  it('has no range for one level or for no passages', () => {
    expect(passageRange(['B1', 'B1'])).toBeNull();
    expect(passageRange([])).toBeNull();
  });
});

describe('isRatingInProgress', () => {
  it('is true only while the queue holds the collection', () => {
    expect(isRatingInProgress({ complexityStatus: 'pending' })).toBe(true);
    expect(isRatingInProgress({ complexityStatus: 'processing' })).toBe(true);
    expect(isRatingInProgress({ complexityStatus: 'error' })).toBe(false);
    expect(isRatingInProgress({ complexityStatus: null })).toBe(false);
  });
});
