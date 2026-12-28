import { describe, it, expect } from 'vitest';
import { diffDictation, scoreDictation, calculateDictationPoints } from '../utils';
import { DICTATION_PASS_THRESHOLD, DICTATION_POINTS_BASE } from '../constants';
import { LANGUAGES } from '@/lib/languages';
import type { ClozeMasteryLevel } from '@/types';

describe('diffDictation', () => {
  it('accepts both Vietnamese tone placements', () => {
    const diff = diffDictation('Hoà bình là sức khoẻ', 'Hòa bình là sức khỏe', LANGUAGES.vi);
    expect(diff.accuracy).toBe(1);
  });

  it('marks an exact transcription fully correct', () => {
    const diff = diffDictation('die kat sit', 'die kat sit');
    expect(diff.correctWords).toBe(3);
    expect(diff.totalWords).toBe(3);
    expect(diff.accuracy).toBe(1);
    expect(diff.expected.every((w) => w.status === 'correct')).toBe(true);
    expect(diff.typed.every((w) => w.status === 'correct')).toBe(true);
  });

  it('ignores case and punctuation', () => {
    const diff = diffDictation('  Die KAT, sit! ', 'die kat sit');
    expect(diff.accuracy).toBe(1);
    expect(diff.correctWords).toBe(3);
    // Original spelling/casing is preserved for display.
    expect(diff.typed.map((w) => w.text)).toEqual(['Die', 'KAT,', 'sit!']);
  });

  it('scores Chinese and Japanese word by word', () => {
    const zh = '我想某一天拜访你的国家。';
    expect(scoreDictation(diffDictation(zh, zh, LANGUAGES.zh)).isPerfect).toBe(true);

    // One wrong character costs one word, not the whole sentence.
    const oneWrong = diffDictation('我想某一天拜访他的国家。', zh, LANGUAGES.zh);
    expect(oneWrong.totalWords).toBeGreaterThan(4);
    expect(oneWrong.correctWords).toBe(oneWrong.totalWords - 1);
    expect(oneWrong.expected.find((w) => w.status === 'missing')?.text).toContain('你');
    expect(oneWrong.typed.find((w) => w.status === 'wrong')?.text).toContain('他');

    const ja = '私は毎日コーヒーを飲みます。';
    const jaDiff = diffDictation('私は毎日お茶を飲みます。', ja, LANGUAGES.ja);
    expect(jaDiff.accuracy).toBeGreaterThan(0.5);
    expect(jaDiff.accuracy).toBeLessThan(1);
  });

  it.each([
    ['zh', '我想某一天拜访你的国家', '我想某一天拜访你的国家。'],
    ['ja', '私は毎日コーヒーを飲みます', '私は、毎日コーヒーを飲みます。'],
    ['fr', 'Ça va', 'Ça va ?'],
    ['fr', 'Bonjour , ça va ?', 'Bonjour, ça va'],
  ] as const)('does not score punctuation that stands alone (%s: %s)', (code, typed, actual) => {
    const diff = diffDictation(typed, actual, LANGUAGES[code]);
    expect(scoreDictation(diff).isPerfect).toBe(true);
    expect(diff.typed.every((w) => w.status === 'correct')).toBe(true);
  });

  it('keeps a spoken sign as a word', () => {
    expect(diffDictation('Tom Mary', 'Tom & Mary').correctWords).toBe(2);
    expect(diffDictation('Tom Mary', 'Tom & Mary').totalWords).toBe(3);
  });

  it.each([
    ['zh', 'an invisible character inside a word', '我想拜\u200b访你', '我想拜访你。'],
    ['zh', 'spacing around spoken signs', 'Tom &  % Mary', 'Tom & % Mary'],
    ['zh', 'punctuation next to a spoken sign', '增长了50%', '增长了50%。'],
  ] as const)('ignores %s: %s', (code, _what, typed, actual) => {
    expect(scoreDictation(diffDictation(typed, actual, LANGUAGES[code])).isPerfect).toBe(true);
  });

  it('counts each spoken sign between two words', () => {
    const diff = diffDictation('Tom & Mary', 'Tom & % Mary', LANGUAGES.zh);
    expect([diff.correctWords, diff.totalWords]).toEqual([3, 4]);
  });

  it('rebuilds the sentence for display with the separator of the script', () => {
    const text = (sentence: string, code: 'zh' | 'fr') => {
      const diff = diffDictation('', sentence, LANGUAGES[code]);
      return diff.expected.map((w) => w.text).join(diff.separator);
    };
    expect(text('你好,我是汤姆。', 'zh')).toBe('你好,我是汤姆。');
    expect(text('Ça va ?', 'fr')).toBe('Ça va ?');
  });

  it('flags a substituted word as wrong on the typed side and missing on the actual side', () => {
    const diff = diffDictation('die hond sit', 'die kat sit');
    expect(diff.correctWords).toBe(2);
    expect(diff.totalWords).toBe(3);
    expect(diff.accuracy).toBeCloseTo(2 / 3);

    const typedStatuses = diff.typed.map((w) => `${w.text}:${w.status}`);
    expect(typedStatuses).toEqual(['die:correct', 'hond:wrong', 'sit:correct']);

    const expectedStatuses = diff.expected.map((w) => `${w.text}:${w.status}`);
    expect(expectedStatuses).toEqual(['die:correct', 'kat:missing', 'sit:correct']);
  });

  it('handles a dropped word (omission)', () => {
    const diff = diffDictation('die sit', 'die kat sit');
    expect(diff.correctWords).toBe(2);
    expect(diff.totalWords).toBe(3);
    expect(diff.expected.find((w) => w.text === 'kat')?.status).toBe('missing');
  });

  it('counts every actual word correct but flags an inserted extra word', () => {
    const diff = diffDictation('die mooi kat sit', 'die kat sit');
    // All three actual words appear in order → accuracy is full…
    expect(diff.correctWords).toBe(3);
    expect(diff.accuracy).toBe(1);
    // …but the spurious "mooi" is flagged wrong, so it isn't a *perfect* match.
    expect(diff.typed.find((w) => w.text === 'mooi')?.status).toBe('wrong');
    expect(scoreDictation(diff).isPerfect).toBe(false);
  });

  it('does not cascade after a reordering (LCS alignment)', () => {
    const diff = diffDictation('kat die sit', 'die kat sit');
    // LCS of [kat,die,sit] vs [die,kat,sit] keeps "sit" plus one of die/kat.
    expect(diff.correctWords).toBe(2);
    expect(diff.totalWords).toBe(3);
  });

  it('scores empty input as zero with everything missing', () => {
    const diff = diffDictation('   ', 'die kat sit');
    expect(diff.correctWords).toBe(0);
    expect(diff.accuracy).toBe(0);
    expect(diff.typed).toHaveLength(0);
    expect(diff.expected.every((w) => w.status === 'missing')).toBe(true);
  });

  it('scores entirely wrong input as zero accuracy', () => {
    const diff = diffDictation('foo bar baz', 'die kat sit');
    expect(diff.correctWords).toBe(0);
    expect(diff.accuracy).toBe(0);
  });
});

describe('scoreDictation', () => {
  it('passes and marks perfect on an exact match', () => {
    const { isPass, isPerfect } = scoreDictation(diffDictation('die kat sit', 'die kat sit'));
    expect(isPass).toBe(true);
    expect(isPerfect).toBe(true);
  });

  it('passes but is not perfect when an extra word is typed', () => {
    const { isPass, isPerfect } = scoreDictation(diffDictation('die kat sit nou', 'die kat sit'));
    expect(isPass).toBe(true);
    expect(isPerfect).toBe(false);
  });

  it('passes at exactly the threshold', () => {
    // 3 of 4 words correct = 0.75, which is the pass threshold.
    const diff = diffDictation('ek het dit gedoen', 'ek het dit verloor');
    expect(diff.accuracy).toBeCloseTo(0.75);
    expect(diff.accuracy).toBeGreaterThanOrEqual(DICTATION_PASS_THRESHOLD);
    expect(scoreDictation(diff).isPass).toBe(true);
  });

  it('fails below the threshold', () => {
    // 2 of 4 words correct = 0.5, below the threshold → reset.
    const diff = diffDictation('ek het foo bar', 'ek het dit verloor');
    expect(diff.accuracy).toBeLessThan(DICTATION_PASS_THRESHOLD);
    expect(scoreDictation(diff).isPass).toBe(false);
    expect(scoreDictation(diff).isPerfect).toBe(false);
  });

  it('fails empty input', () => {
    const { isPass, isPerfect } = scoreDictation(diffDictation('', 'die kat sit'));
    expect(isPass).toBe(false);
    expect(isPerfect).toBe(false);
  });
});

describe('calculateDictationPoints', () => {
  it('awards base points for a perfect first pass (mastery 25)', () => {
    expect(calculateDictationPoints(25, 1)).toBe(DICTATION_POINTS_BASE);
  });

  it('scales points up with the mastery reached', () => {
    expect(calculateDictationPoints(100, 1)).toBe(DICTATION_POINTS_BASE * 4);
  });

  it('scales points down with accuracy (partial credit for minor errors)', () => {
    // 12 * (25/25) * 0.8 = 9.6 → 10
    expect(calculateDictationPoints(25, 0.8)).toBe(10);
    expect(calculateDictationPoints(25, 0.8)).toBeLessThan(calculateDictationPoints(25, 1));
  });

  it('awards nothing at mastery 0 (a failed attempt)', () => {
    expect(calculateDictationPoints(0 as ClozeMasteryLevel, 0)).toBe(0);
  });
});
