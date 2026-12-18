import type { MONTHS } from './constants';

export interface ActivityParts {
  dictionaryLookups: number;
  clozePracticed: number;
  minutesRead: number;
  ankiReviews: number;
}

export interface ActivityDay {
  date: string; // YYYY-MM-DD
  count: number;
  // Per-activity breakdown for the hover tooltip. Optional so callers that only
  // have a composite count still type-check; the sum should equal `count`.
  parts?: ActivityParts;
}

export type ActivityUnit = 'actions' | 'lookups';

export interface ActivityHeatmapProps {
  data: ActivityDay[];
  /** The counted unit. It selects the text of the totals. Defaults to "lookups". */
  unit?: ActivityUnit;
  /**
   * Today's calendar date (YYYY-MM-DD) in the user's configured time zone — the
   * last cell the grid renders. Must be derived the same way as the data's date
   * keys (timezone-aware, never UTC) or today's column is dropped in the morning
   * for zones ahead of UTC (issue #192). Falls back to the device's local date.
   */
  endDate?: string;
  colorScheme?: {
    empty: string;
    level1: string;
    level2: string;
    level3: string;
    level4: string;
  };
}

/** One rendered grid cell: a calendar date (YYYY-MM-DD) and its activity. */
export interface HeatmapCell {
  date: string;
  count: number;
  dayOfWeek: number;
  parts?: ActivityParts;
}

/** A month anchored at the grid column where that month first appears. `label`
 *  is a message key below `stats.heatmap.months`. */
export interface MonthLabel {
  label: (typeof MONTHS)[number];
  weekIndex: number;
  span: number;
}
