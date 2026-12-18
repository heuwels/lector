import { createTranslator } from 'use-intl/core';
import { describe, expect, it } from 'vitest';
import en from '@/i18n/messages/en';
import { formats } from '@/i18n/formats';
import { COLLECTION_LABEL_KEYS, DICTATION_SPEEDS, MASTERY_LABEL_KEYS } from '../constants';

// The practice messages that hold arguments or plural rules (#591). Each
// expectation is the exact English text that the page showed before the
// extraction.
const t = createTranslator({ locale: 'en', messages: en, namespace: 'practice', formats });

describe('practice messages', () => {
  it('shows "?" on the hint button until a letter is revealed, then the count', () => {
    expect(t('cloze.hint', { count: 0 })).toBe('Hint (?)');
    expect(t('cloze.hint', { count: 1 })).toBe('Hint (1 letter)');
    expect(t('cloze.hint', { count: 2 })).toBe('Hint (2 letters)');
  });

  it('shows each dictation speed as a multiplier', () => {
    expect(DICTATION_SPEEDS.map((speed) => t('dictation.speedOption', { speed }))).toEqual([
      '1x',
      '0.75x',
      '0.5x',
    ]);
  });

  it('shows the replay budget', () => {
    expect(t('dictation.listenAgainRemaining', { count: 3 })).toBe('Listen Again (3 left)');
    expect(t('dictation.listenAgainRemaining', { count: 1 })).toBe('Listen Again (1 left)');
  });

  it('shows the dictation accuracy, with the points in one message', () => {
    const values = { percent: 75, correct: 3, total: 4 };
    expect(t('dictation.accuracy', values)).toBe('75% correct (3/4 words)');
    expect(
      t.markup('dictation.accuracyWithPoints', {
        ...values,
        points: 12,
        gold: (chunks) => `<b>${chunks}</b>`,
      }),
    ).toBe('75% correct (3/4 words)<b> · +12 points</b>');
  });

  it('groups the digits of the total points and of no other count', () => {
    expect(t('complete.totalPoints', { points: 1234 })).toBe('1,234 total points');
    expect(t('complete.score', { correct: 18, answered: 20 })).toBe('18/20 correct');
    expect(t('setup.reviewDue', { count: 1200 })).toBe('Review Due (1200)');
    expect(t('setup.dueCount', { count: 7 })).toBe('7 due');
    expect(t('setup.masteredCount', { mastered: 12, total: 500 })).toBe('12/500 mastered');
    expect(t('feedback.points', { points: 8 })).toBe('+8 points');
  });

  it('puts the word in the name of a look-up button', () => {
    expect(t('cloze.lookUpWord', { word: 'huis' })).toBe('Look up huis');
  });

  it('keeps the apostrophes and the ampersand as plain text', () => {
    expect(t('onboarding.recoveryHeading')).toBe("Your practice words aren't ready yet");
    expect(t('empty.newBody')).toContain("You've seen all the sentences");
    expect(t('blacklist.title')).toBe('Skip & hide this sentence');
  });

  it('has a message for each key in the constants', () => {
    expect(Object.values(COLLECTION_LABEL_KEYS).map((key) => t(key))).toEqual([
      'Top 500',
      '500-1000',
      '1000-2000',
    ]);
    expect(Object.values(MASTERY_LABEL_KEYS).map((key) => t(key))).toEqual([
      'New',
      'Learning',
      'Familiar',
      'Almost There',
      'Mastered',
    ]);
  });
});
