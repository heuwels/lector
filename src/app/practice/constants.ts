import { ClozeCollection } from '@/types';

export const ANKI_CLOZE_DECK_SETTING_KEY = 'lector-anki-cloze-deck';
export const ROUND_SIZES = [10, 20, 30, 40, 50] as const;

// Message keys in the `practice` namespace, not text: the component calls
// `t()` with each key. A collection without a key has no label.
export const COLLECTION_LABEL_KEYS = {
  top500: 'collections.top500',
  top1000: 'collections.top1000',
  top2000: 'collections.top2000',
} as const satisfies Partial<Record<ClozeCollection, string>>;

// Message keys in the `practice` namespace for each mastery level.
export const MASTERY_LABEL_KEYS = {
  0: 'mastery.new',
  25: 'mastery.learning',
  50: 'mastery.familiar',
  75: 'mastery.almostThere',
  100: 'mastery.mastered',
} as const;

export const VISIBLE_COLLECTIONS: ClozeCollection[] = ['top500', 'top1000', 'top2000'];

// --- Dictation mode ---------------------------------------------------------

// localStorage key for the chosen practice format (cloze | dictation).
export const PRACTICE_FORMAT_SETTING_KEY = 'lector-practice-format';

// Fraction of the sentence's words that must be correct for a dictation attempt
// to count as a pass (advances the SRS card). Below this, the card hard-resets,
// matching cloze's "a miss resets mastery" rule. 0.75 lets a single slip through
// on the short (4–6 word) starter sentences while still failing a genuine miss.
export const DICTATION_PASS_THRESHOLD = 0.75;

// Base points for a perfect dictation at mastery 25 (scaled by mastery reached
// and accuracy). Higher than cloze typing (8) because transcribing a whole
// sentence from audio is harder than filling one blank.
export const DICTATION_POINTS_BASE = 12;

// How many times the learner may replay the audio ("Listen Again") before the
// control locks — the sentence is revealed on submit regardless.
export const DICTATION_MAX_REPLAYS = 3;

// Playback speed multipliers offered during dictation (× the normal TTS rate).
export const DICTATION_SPEEDS = [1, 0.75, 0.5] as const;

/**
 * The language of the translation of each cloze sentence. The sentence banks
 * and the `clozeSentences` table hold English for every gloss language (#717).
 * The feedback isolates the translation in this language (#593).
 */
export const CLOZE_TRANSLATION_LANGUAGE = 'en' as const;
