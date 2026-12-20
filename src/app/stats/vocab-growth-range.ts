// Time-range options for the stats page. `days: null` means "all time". Each
// `labelKey` is a message key below `stats.range`.
export const RANGE_OPTIONS = [
  { labelKey: 'days30', days: 30 },
  { labelKey: 'days90', days: 90 },
  { labelKey: 'year', days: 365 },
  { labelKey: 'all', days: null },
] as const;

export type VocabGrowthRange = (typeof RANGE_OPTIONS)[number]['days'];

export const DEFAULT_VOCAB_GROWTH_RANGE = 365;
const STORAGE_KEY = 'lector-vocab-growth-range';

export function readVocabGrowthRange(): VocabGrowthRange {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    const option = RANGE_OPTIONS.find(({ days }) => String(days) === saved);
    if (option) return option.days;
  } catch {
    // Storage can be blocked by browser policy.
  }
  return DEFAULT_VOCAB_GROWTH_RANGE;
}

export function saveVocabGrowthRange(range: VocabGrowthRange): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(range));
  } catch {
    // The selection still works for the current page.
  }
}
