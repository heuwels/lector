import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import I18nProvider from '@/i18n/provider';
import type { WordState } from '@/types';
import VocabStats from './VocabStats';
import { knownGapNote, vocabTileCounts, type VocabRowCounts } from './vocab-counts';

const states = (counts: Partial<Record<WordState, number>>): Record<WordState, number> => ({
  new: 0,
  level1: 0,
  level2: 0,
  level3: 0,
  level4: 0,
  known: 0,
  ignored: 0,
  ...counts,
});

// 14 saved entries are known. A bulk action marked 298 more words known in
// knownWords only, and a plain import set 5 words to level2.
const rows: VocabRowCounts = {
  total: 20,
  byState: states({ new: 1, level1: 3, known: 14, ignored: 2 }),
};
const fluency = { byState: states({ level1: 3, level2: 5, known: 312, ignored: 2 }) };

describe('vocabTileCounts', () => {
  it('takes Learning, Known and Ignored from knownWords, and Saved entries from the rows', () => {
    expect(vocabTileCounts(rows, fluency)).toEqual({
      saved: 20,
      learning: 8,
      known: 312,
      ignored: 2,
      savedKnown: 14,
    });
  });

  it('falls back to the rows when the knownWords counts are not available', () => {
    expect(vocabTileCounts(rows, null)).toEqual({
      saved: 20,
      learning: 3,
      known: 14,
      ignored: 2,
      savedKnown: 14,
    });
  });
});

describe('knownGapNote', () => {
  it('explains the gap between the Known figure and the saved entries', () => {
    expect(knownGapNote(vocabTileCounts(rows, fluency))).toBe(
      '312 known words. Of these, 14 are saved entries. The list and its Known filter show saved entries only.',
    );
  });

  it('uses the singular for one word', () => {
    const one = vocabTileCounts(
      { total: 1, byState: states({ known: 1 }) },
      { byState: states({ known: 2 }) },
    );
    expect(knownGapNote(one)).toBe(
      '2 known words. Of these, 1 is a saved entry. The list and its Known filter show saved entries only.',
    );
  });

  it('does not group the digits, as the tiles do not', () => {
    const many = vocabTileCounts(
      { total: 1, byState: states({ known: 1 }) },
      { byState: states({ known: 1 }) },
    );
    expect(knownGapNote({ ...many, known: 1, savedKnown: 0 })).toBe(
      '1 known word. Of these, 0 are saved entries. The list and its Known filter show saved entries only.',
    );
    expect(knownGapNote({ ...many, known: 12345, savedKnown: 1200 })).toBe(
      '12345 known words. Of these, 1200 are saved entries. The list and its Known filter show saved entries only.',
    );
  });

  it('is null when the two figures agree', () => {
    expect(knownGapNote(vocabTileCounts(rows, null))).toBeNull();
  });
});

describe('VocabStats', () => {
  const render = (counts: ReturnType<typeof vocabTileCounts>) =>
    renderToStaticMarkup(createElement(I18nProvider, null, createElement(VocabStats, { counts })));

  it('shows the Known figure and the note when the figures differ', () => {
    const html = render(vocabTileCounts(rows, fluency));
    expect(html).toMatch(/data-testid="vocab-known-count"[^>]*>312</);
    expect(html).toContain('data-testid="vocab-known-note"');
    expect(html).toContain('Saved entries');
    expect(html).toContain(
      '312 known words. Of these, 14 are saved entries. The list and its Known filter show saved entries only.',
    );
  });

  it('hides the note when the figures agree', () => {
    expect(render(vocabTileCounts(rows, null))).not.toContain('vocab-known-note');
  });
});
