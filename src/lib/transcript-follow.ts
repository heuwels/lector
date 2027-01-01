import type { TranscriptSegment } from '@/types';

/**
 * How the reader follows a playing YouTube transcript. Persisted per browser,
 * like the annotation mode — a reading preference, not lesson data.
 */
export interface FollowPrefs {
  /** `sentence` stops the video every `stopAfter` cues. */
  mode: 'continuous' | 'sentence';
  /** Cues to play before sentence mode stops. */
  stopAfter: number;
  /** Stop the video when the learner looks a word up, so the cue holds still. */
  pauseOnLookup: boolean;
}

export const FOLLOW_PREFS_DEFAULTS: FollowPrefs = {
  mode: 'continuous',
  stopAfter: 2,
  pauseOnLookup: true,
};

export const MIN_STOP_AFTER = 1;
export const MAX_STOP_AFTER = 10;

/** A whole number of cues inside the range; a non-number keeps the default. */
export function clampStopAfter(value: number): number {
  if (!Number.isFinite(value)) return FOLLOW_PREFS_DEFAULTS.stopAfter;
  return Math.min(MAX_STOP_AFTER, Math.max(MIN_STOP_AFTER, Math.round(value)));
}

/**
 * Only a stored value the interface offers is honoured; anything else keeps the
 * default. `pauseOnLookup` is the one boolean, so only its two literals count —
 * a stored value that is not `true` or `false` keeps the default.
 *
 * A key with no value at all (`null`, or absent) keeps the default too. It must
 * not reach `Number()`: `Number(null)` is 0, which would clamp a first-time
 * reader to one sentence instead of the default two.
 */
export function parseFollowPrefs(
  values: Partial<Record<keyof FollowPrefs, string | null | undefined>>,
): FollowPrefs {
  const mode = values.mode;
  const stopAfter = values.stopAfter;
  const pauseOnLookup = values.pauseOnLookup;
  return {
    mode: mode === 'sentence' || mode === 'continuous' ? mode : FOLLOW_PREFS_DEFAULTS.mode,
    stopAfter:
      stopAfter == null ? FOLLOW_PREFS_DEFAULTS.stopAfter : clampStopAfter(Number(stopAfter)),
    pauseOnLookup:
      pauseOnLookup === 'true' || pauseOnLookup === 'false'
        ? pauseOnLookup === 'true'
        : FOLLOW_PREFS_DEFAULTS.pauseOnLookup,
  };
}

/**
 * The cue the playhead is inside, or the last one it passed: the greatest index
 * whose `start` is at or before `seconds`. -1 before the first cue.
 */
export function segmentIndexAt(segments: readonly TranscriptSegment[], seconds: number): number {
  let low = 0;
  let high = segments.length - 1;
  let answer = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (segments[mid].start <= seconds) {
      answer = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return answer;
}

/**
 * How many cue boundaries the playhead crossed past `anchor`. Zero while the
 * playhead is inside the anchor cue, or behind it (a seek back). Sentence mode
 * stops once this reaches the learner's chosen number of cues.
 */
export function cueAdvance(
  segments: readonly TranscriptSegment[],
  seconds: number,
  anchor: number,
): number {
  return Math.max(0, segmentIndexAt(segments, seconds) - anchor);
}
