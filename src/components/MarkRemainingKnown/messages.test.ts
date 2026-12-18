import { describe, expect, it } from 'vitest';
import { getTranslator } from '@/i18n/translator';
import { LANGUAGES } from '@/lib/languages';
import { markRemainingBlockedReason } from '@/components/MarkdownReader/remaining-words';

describe('reader messages with arguments', () => {
  const t = getTranslator('reader');

  it('counts the new words in the toast', () => {
    expect(t('markRemaining.marked', { count: 1 })).toBe('Lector marked 1 new word as known.');
    expect(t('markRemaining.marked', { count: 0 })).toBe('Lector marked 0 new words as known.');
    expect(t('markRemaining.marked', { count: 12 })).toBe('Lector marked 12 new words as known.');
  });

  it('shows a large count with no group separator, as before', () => {
    expect(t('markRemaining.marked', { count: 1234 })).toBe(
      'Lector marked 1234 new words as known.',
    );
  });

  it('counts the new words in the dialog', () => {
    expect(t.markup('markRemaining.description', { count: 1, words: (chunks) => chunks })).toBe(
      'Lector marks 1 new word in this lesson as known. Words with a level, known words, and ignored words do not change.',
    );
    expect(t.markup('markRemaining.description', { count: 3, words: (chunks) => chunks })).toBe(
      'Lector marks 3 new words in this lesson as known. Words with a level, known words, and ignored words do not change.',
    );
  });

  it('names the lesson language when the control is blocked', () => {
    expect(markRemainingBlockedReason(LANGUAGES.af, 'af')).toBeNull();
    expect(markRemainingBlockedReason(LANGUAGES.af, 'de')).toBe(
      'This lesson is in Afrikaans. Make Afrikaans your active language to use this control.',
    );
  });

  it('builds the caption line with and without a channel', () => {
    expect(t('markdown.captionSource', { kind: 'asr' })).toBe(
      'Auto-generated captions · Open on YouTube',
    );
    expect(t('markdown.captionSource', { kind: 'manual' })).toBe(
      'Creator captions · Open on YouTube',
    );
    expect(t('markdown.captionSourceWithChannel', { kind: 'asr', channel: 'Kanaal' })).toBe(
      'Auto-generated captions · Kanaal · Open on YouTube',
    );
  });

  it('keeps the text of messages with arguments', () => {
    expect(t('page.onboardingWordAdded', { word: 'son', ready: 2 })).toBe(
      '“son” added — 2 of 3 review words ready',
    );
    expect(t('transcription.pendingBody', { title: 'Les 1' })).toBe(
      '“Les 1” is being transcribed in the background. This usually takes a few minutes; the lesson opens automatically when it’s ready.',
    );
    expect(t('drawer.onboarding.ready', { saved: 2, target: 3 })).toBe('2/3 ready');
    expect(t('drawer.showAll', { count: 20 })).toBe('Show all (20)');
    expect(t('listen.sentenceProgress', { current: 2, total: 9 })).toBe('Sentence 2 of 9');
    expect(t('listen.skipBack', { seconds: 5 })).toBe('Back 5 seconds');
    expect(t('markdown.editHint')).toBe(
      "Markdown is supported. Vocab state is keyed by word, so edits don't reset your progress.",
    );
    expect(t('drawer.enrichTitle')).toBe('Add IPA, etymology, full senses & related forms');
  });
});
