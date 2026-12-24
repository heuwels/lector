import { describe, expect, it } from 'vitest';
import type { TranscriptSegment } from '@/types';
import {
  FOLLOW_PREFS_DEFAULTS,
  MAX_STOP_AFTER,
  MIN_STOP_AFTER,
  clampStopAfter,
  cueAdvance,
  parseFollowPrefs,
  segmentIndexAt,
} from './transcript-follow';

const SEGMENTS: TranscriptSegment[] = [
  { start: 0, end: 3, text: 'a' },
  { start: 3, end: 7, text: 'b' },
  { start: 7, end: 9, text: 'c' },
  { start: 9, end: 12, text: 'd' },
];

describe('segmentIndexAt', () => {
  it('returns the cue the playhead is inside', () => {
    expect(segmentIndexAt(SEGMENTS, 0)).toBe(0);
    expect(segmentIndexAt(SEGMENTS, 2.9)).toBe(0);
    expect(segmentIndexAt(SEGMENTS, 3)).toBe(1);
    expect(segmentIndexAt(SEGMENTS, 6.5)).toBe(1);
  });

  it('holds the last cue past its end, and is -1 before the first', () => {
    expect(segmentIndexAt(SEGMENTS, 99)).toBe(3);
    expect(segmentIndexAt(SEGMENTS, -1)).toBe(-1);
  });

  it('handles an empty transcript', () => {
    expect(segmentIndexAt([], 5)).toBe(-1);
  });
});

describe('cueAdvance', () => {
  it('counts the boundaries crossed past the anchor', () => {
    expect(cueAdvance(SEGMENTS, 2, 0)).toBe(0);
    expect(cueAdvance(SEGMENTS, 3, 0)).toBe(1);
    expect(cueAdvance(SEGMENTS, 8, 0)).toBe(2);
    expect(cueAdvance(SEGMENTS, 8, 1)).toBe(1);
  });

  it('never counts backwards', () => {
    expect(cueAdvance(SEGMENTS, 1, 2)).toBe(0);
  });
});

describe('clampStopAfter', () => {
  it('keeps a whole number inside the range', () => {
    expect(clampStopAfter(2)).toBe(2);
    expect(clampStopAfter(0)).toBe(MIN_STOP_AFTER);
    expect(clampStopAfter(99)).toBe(MAX_STOP_AFTER);
    expect(clampStopAfter(2.6)).toBe(3);
  });

  it('falls back to the default for a value that is not a number', () => {
    expect(clampStopAfter(Number.NaN)).toBe(FOLLOW_PREFS_DEFAULTS.stopAfter);
    expect(clampStopAfter(Number.POSITIVE_INFINITY)).toBe(FOLLOW_PREFS_DEFAULTS.stopAfter);
  });
});

describe('parseFollowPrefs', () => {
  it('defaults to continuous playback that stops after two sentences', () => {
    expect(parseFollowPrefs({})).toEqual(FOLLOW_PREFS_DEFAULTS);
    expect(FOLLOW_PREFS_DEFAULTS).toEqual({
      mode: 'continuous',
      stopAfter: 2,
      pauseOnLookup: true,
    });
  });

  it('keeps the default count for a first-time reader', () => {
    // localStorage returns null for a key that was never written, and
    // `Number(null)` is 0 — a first-time reader must still get two sentences.
    expect(parseFollowPrefs({ mode: null, stopAfter: null, pauseOnLookup: null })).toEqual(
      FOLLOW_PREFS_DEFAULTS,
    );
    expect(parseFollowPrefs({ stopAfter: '' }).stopAfter).toBe(MIN_STOP_AFTER);
  });

  it('reads a stored mode and sentence count', () => {
    expect(parseFollowPrefs({ mode: 'sentence', stopAfter: '4' })).toEqual({
      mode: 'sentence',
      stopAfter: 4,
      pauseOnLookup: true,
    });
  });

  it('ignores a mode the interface does not offer, and clamps a count', () => {
    expect(parseFollowPrefs({ mode: 'word' })).toEqual(FOLLOW_PREFS_DEFAULTS);
    expect(parseFollowPrefs({ stopAfter: '1000' }).stopAfter).toBe(MAX_STOP_AFTER);
    expect(parseFollowPrefs({ stopAfter: 'x' }).stopAfter).toBe(FOLLOW_PREFS_DEFAULTS.stopAfter);
  });

  it('pauses on a lookup unless the learner turns it off', () => {
    expect(FOLLOW_PREFS_DEFAULTS.pauseOnLookup).toBe(true);
    expect(parseFollowPrefs({}).pauseOnLookup).toBe(true);
    expect(parseFollowPrefs({ pauseOnLookup: 'false' }).pauseOnLookup).toBe(false);
    expect(parseFollowPrefs({ pauseOnLookup: 'true' }).pauseOnLookup).toBe(true);
  });

  it('keeps the default for a stored flag that is neither true nor false', () => {
    expect(parseFollowPrefs({ pauseOnLookup: 'yes' }).pauseOnLookup).toBe(true);
    expect(parseFollowPrefs({ pauseOnLookup: null }).pauseOnLookup).toBe(true);
  });
});
