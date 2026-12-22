import type { WordPanelState } from './types';

/** The source of the meaning that Lector saves with a word (#621). */
export type MeaningChoice = 'dictionary' | 'ai' | 'custom';

type Panel = Pick<
  WordPanelState,
  | 'word'
  | 'isPhrase'
  | 'translation'
  | 'dictEntry'
  | 'aiContextTranslation'
  | 'aiTranslated'
  | 'existingEntry'
  | 'meaningChoice'
  | 'customMeaning'
>;

const joined = (senses: Array<{ gloss: string }>) => senses.map((sense) => sense.gloss).join('; ');

/** True when the built-in dictionary holds the word. A cache row is an AI meaning, not this. */
export function hasDictionaryMeaning(panel: Panel): boolean {
  return (
    !!panel.dictEntry && panel.dictEntry.source !== 'cache' && panel.dictEntry.senses.length > 0
  );
}

export function dictionaryMeaning(panel: Panel): string | null {
  return hasDictionaryMeaning(panel) ? joined(panel.dictEntry!.senses) : null;
}

/**
 * The AI meaning. For a dictionary word it is the in-context translation, or the accepted
 * meaning from the cache. For a word with no dictionary entry it is the cache row or the
 * translation that the AI model gave in this lookup.
 */
export function aiMeaning(panel: Panel): string | null {
  if (panel.aiContextTranslation) return panel.aiContextTranslation;
  if (hasDictionaryMeaning(panel)) return null;
  if (panel.dictEntry?.source === 'cache' && !panel.aiTranslated) {
    return joined(panel.dictEntry.senses) || null;
  }
  return panel.aiTranslated ? panel.translation || null : null;
}

const savedMeaning = (panel: Panel) => panel.existingEntry?.translation?.trim() || null;

/** The choice when the user selected nothing. A saved meaning selects its own source. */
export function defaultMeaningChoice(panel: Panel): MeaningChoice {
  const dictionary = dictionaryMeaning(panel);
  const ai = aiMeaning(panel);
  const saved = savedMeaning(panel);
  if (saved) {
    if (saved === ai) return 'ai';
    if (saved === dictionary) return 'dictionary';
    return 'custom';
  }
  if (ai) return 'ai';
  if (dictionary) return 'dictionary';
  return 'custom';
}

export function activeMeaningChoice(panel: Panel): MeaningChoice {
  return panel.meaningChoice ?? defaultMeaningChoice(panel);
}

/** The text of the free text entry. Before the user types, it is a saved meaning of their own. */
export function customMeaningText(panel: Panel): string {
  if (panel.customMeaning !== null) return panel.customMeaning;
  const saved = savedMeaning(panel);
  if (!saved) return '';
  return saved === aiMeaning(panel) || saved === dictionaryMeaning(panel) ? '' : saved;
}

/** The meaning that an accept action saves: Known, a level, or Save. */
export function acceptedMeaning(panel: Panel): string {
  const fallback = panel.translation ?? '';
  // A phrase has one meaning, from the AI model or from the vocabulary.
  if (panel.isPhrase) return fallback;
  const choice = activeMeaningChoice(panel);
  if (choice === 'custom') return customMeaningText(panel).trim() || fallback;
  if (choice === 'ai') return aiMeaning(panel) ?? fallback;
  return dictionaryMeaning(panel) ?? fallback;
}
