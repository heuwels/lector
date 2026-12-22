import { describe, expect, it } from 'vitest';
import type { VocabEntry } from '@/types';
import {
  acceptedMeaning,
  activeMeaningChoice,
  aiMeaning,
  customMeaningText,
  defaultMeaningChoice,
  dictionaryMeaning,
} from './meaning';

type Panel = Parameters<typeof acceptedMeaning>[0];

const base: Panel = {
  word: 'ziehen',
  isPhrase: false,
  translation: null,
  dictEntry: null,
  aiContextTranslation: null,
  aiTranslated: false,
  existingEntry: null,
  meaningChoice: null,
  customMeaning: null,
};

const dictEntry = {
  word: 'ziehen',
  source: 'dict' as const,
  senses: [
    { partOfSpeech: 'verb', gloss: 'to pull' },
    { partOfSpeech: 'verb', gloss: 'to move' },
  ],
};
const dictionaryPanel: Panel = { ...base, dictEntry, translation: 'to pull; to move' };
const saved = (translation: string) => ({ translation }) as VocabEntry;

describe('the meaning that Lector saves with a word (#621)', () => {
  it('selects the dictionary for a dictionary word with no AI translation', () => {
    expect(dictionaryMeaning(dictionaryPanel)).toBe('to pull; to move');
    expect(aiMeaning(dictionaryPanel)).toBeNull();
    expect(defaultMeaningChoice(dictionaryPanel)).toBe('dictionary');
    expect(acceptedMeaning(dictionaryPanel)).toBe('to pull; to move');
  });

  it('selects the AI translation when one is there, and keeps the dictionary as an option', () => {
    const panel = {
      ...dictionaryPanel,
      aiContextTranslation: 'to drag',
      meaningChoice: 'ai' as const,
    };
    expect(dictionaryMeaning(panel)).toBe('to pull; to move');
    expect(acceptedMeaning(panel)).toBe('to drag');
    expect(acceptedMeaning({ ...panel, meaningChoice: 'dictionary' })).toBe('to pull; to move');
  });

  it('selects the source of the saved meaning when the word opens again', () => {
    const withAi = { ...dictionaryPanel, aiContextTranslation: 'to drag' };
    expect(defaultMeaningChoice({ ...withAi, existingEntry: saved('to drag') })).toBe('ai');
    expect(defaultMeaningChoice({ ...withAi, existingEntry: saved('to pull; to move') })).toBe(
      'dictionary',
    );
    const own = { ...withAi, existingEntry: saved('to haul') };
    expect(defaultMeaningChoice(own)).toBe('custom');
    expect(customMeaningText(own)).toBe('to haul');
    expect(acceptedMeaning(own)).toBe('to haul');
  });

  it('saves the free text, and saves the other meaning when the free text is empty', () => {
    const typed = {
      ...dictionaryPanel,
      meaningChoice: 'custom' as const,
      customMeaning: ' to tug ',
    };
    expect(acceptedMeaning(typed)).toBe('to tug');
    expect(acceptedMeaning({ ...typed, customMeaning: '  ' })).toBe('to pull; to move');
  });

  it('reads an accepted cache row as the AI meaning for a word with no dictionary entry', () => {
    const panel: Panel = {
      ...base,
      translation: 'invented',
      dictEntry: { word: 'xq', source: 'cache', senses: [{ partOfSpeech: '', gloss: 'invented' }] },
    };
    expect(dictionaryMeaning(panel)).toBeNull();
    expect(aiMeaning(panel)).toBe('invented');
    expect(activeMeaningChoice(panel)).toBe('ai');
  });

  it('reads a fresh AI gloss as the AI meaning, and a saved meaning alone as free text', () => {
    expect(aiMeaning({ ...base, translation: 'made-up', aiTranslated: true })).toBe('made-up');
    const onlySaved = { ...base, translation: 'my note', existingEntry: saved('my note') };
    expect(aiMeaning(onlySaved)).toBeNull();
    expect(defaultMeaningChoice(onlySaved)).toBe('custom');
    expect(acceptedMeaning(onlySaved)).toBe('my note');
  });

  it('keeps the one meaning of a phrase', () => {
    const phrase = {
      ...base,
      word: 'auf jeden Fall',
      isPhrase: true,
      translation: 'in any case',
      customMeaning: 'x',
    };
    expect(acceptedMeaning({ ...phrase, meaningChoice: 'custom' })).toBe('in any case');
  });

  it('lets the learner write a meaning for a word that has a space', () => {
    const compound = { ...base, word: 'học sinh', translation: 'pupil', customMeaning: 'student' };
    expect(acceptedMeaning({ ...compound, meaningChoice: 'custom' })).toBe('student');
  });
});
