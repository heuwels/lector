import type { FluencyStats } from '@/lib/data-layer';
import type { WordState } from '@/types';

export interface VocabRowCounts {
  total: number;
  byState: Record<WordState, number>;
}

export interface VocabTileCounts {
  /** Saved vocab entries: the rows of the list below the tiles. */
  saved: number;
  learning: number;
  known: number;
  ignored: number;
  /** Saved entries in the state `known`. */
  savedKnown: number;
}

/**
 * Learning, Known and Ignored come from the `knownWords` counts, the source of
 * the language menu and the Stats page. `rows` is the fallback when those
 * counts are not available.
 */
export function vocabTileCounts(
  rows: VocabRowCounts,
  fluency: Pick<FluencyStats, 'byState'> | null,
): VocabTileCounts {
  const source = fluency?.byState ?? rows.byState;
  return {
    saved: rows.total,
    learning: source.level1 + source.level2 + source.level3 + source.level4,
    known: source.known,
    ignored: source.ignored,
    savedKnown: rows.byState.known,
  };
}

/** The note under the tiles, or null when the two known figures agree. */
export function knownGapNote(counts: VocabTileCounts): string | null {
  if (counts.known === counts.savedKnown) return null;
  const known = counts.known === 1 ? '1 known word' : `${counts.known} known words`;
  const saved =
    counts.savedKnown === 1 ? '1 is a saved entry' : `${counts.savedKnown} are saved entries`;
  return `${known}. Of these, ${saved}. The list and its Known filter show saved entries only.`;
}
