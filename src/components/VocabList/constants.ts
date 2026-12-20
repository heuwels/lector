import { WordState } from '@/types';

export type StateFilter = WordState | 'all' | 'learning';

/**
 * The message namespace of each label: `vocab.filters.state` for the two
 * groups, `vocab.states` for one word state.
 */
export const stateFilters = [
  { value: 'all', group: true },
  { value: 'learning', group: true },
  { value: 'new', group: false },
  { value: 'level1', group: false },
  { value: 'level2', group: false },
  { value: 'level3', group: false },
  { value: 'level4', group: false },
  { value: 'known', group: false },
  { value: 'ignored', group: false },
] as const satisfies readonly { value: StateFilter; group: boolean }[];

/** Filter on whether an entry is in Anki (pushedToAnki). */
export type AnkiFilter = 'all' | 'in-anki' | 'not-in-anki';

/** `labelKey` is a key of `vocab.filters.anki`. */
export const ankiFilters = [
  { value: 'all', labelKey: 'all' },
  { value: 'in-anki', labelKey: 'inAnki' },
  { value: 'not-in-anki', labelKey: 'notInAnki' },
] as const satisfies readonly { value: AnkiFilter; labelKey: string }[];

/** Page-size choices offered by the vocab list pagination control. */
export const PAGE_SIZE_OPTIONS = [25, 50, 100, 200] as const;

/** Default rows per page when the user hasn't picked one. */
export const DEFAULT_PAGE_SIZE = 50;

// State sort order for sorting
export const stateOrder: Record<WordState, number> = {
  new: 0,
  level1: 1,
  level2: 2,
  level3: 3,
  level4: 4,
  known: 5,
  ignored: 6,
};

/** The collection filter value for words that an AI assistant saved. No collection id has this form. */
export const ASSISTANT_SOURCE_FILTER = 'source:assistant';
