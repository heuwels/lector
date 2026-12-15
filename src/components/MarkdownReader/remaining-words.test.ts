import { describe, expect, it } from 'vitest';
import { foldWord, LANGUAGES, makeWordSegmentation } from '@/lib/languages';
import type { WordState } from '@/types';
import {
  markRemainingBlockedReason,
  markdownWordTokens,
  plainWordTokens,
  remainingNewWords,
} from './remaining-words';

const af = LANGUAGES.af;
const it_ = LANGUAGES.it;

describe('markdownWordTokens', () => {
  it('collects words from paragraphs, list items, and inline markup', () => {
    const md = 'Die **groot** hond.\n\n- een *kat*\n- `kode` hier\n\n> Sy lag.';
    expect(markdownWordTokens(md, af)).toEqual([
      'Die',
      'groot',
      'hond',
      'een',
      'kat',
      'kode',
      'hier',
      'Sy',
      'lag',
    ]);
  });

  it('skips link targets, image alt text, raw HTML, and headings', () => {
    const md = [
      '# Titel woord',
      '',
      'Lees [die storie](https://example.com/pad) nou.',
      '',
      '![prent beskrywing](https://example.com/prent.png)',
      '',
      '<div>versteek</div>',
    ].join('\n');
    expect(markdownWordTokens(md, af)).toEqual(['Lees', 'die', 'storie', 'nou']);
  });

  it('uses the stored segmentation for an unspaced script', () => {
    const segmentation = makeWordSegmentation(['我', '喜欢', '读书']);
    expect(markdownWordTokens('我喜欢读书。', LANGUAGES.zh, segmentation)).toEqual([
      '我',
      '喜欢',
      '读书',
    ]);
  });
});

describe('plainWordTokens', () => {
  it('tokenizes each transcript line as plain text', () => {
    expect(plainWordTokens(['Goeie môre.', '# nie markdown nie'], af)).toEqual([
      'Goeie',
      'môre',
      'nie',
      'markdown',
      'nie',
    ]);
  });
});

describe('remainingNewWords', () => {
  const map = (entries: Array<[string, WordState]>) => new Map(entries);

  it('folds and de-duplicates the tokens', () => {
    expect(remainingNewWords(['Hond', 'hond', 'HOND', 'Kat'], af, new Map())).toEqual([
      'hond',
      'kat',
    ]);
  });

  it('keeps words with no state or state new, and leaves every other state alone', () => {
    const known = map([
      ['een', 'new'],
      ['twee', 'level1'],
      ['drie', 'level4'],
      ['vier', 'known'],
      ['vyf', 'ignored'],
    ]);
    const tokens = ['een', 'Twee', 'drie', 'vier', 'Vyf', 'ses'];
    expect(remainingNewWords(tokens, af, known)).toEqual(['een', 'ses']);
  });

  it('returns nothing when no new word remains', () => {
    expect(remainingNewWords(['hond'], af, map([['hond', 'known']]))).toEqual([]);
  });

  it('treats a token as coloured when its apostrophe stem has a state', () => {
    const known = map([['acqua', 'level2']]);
    expect(remainingNewWords(["l'acqua", 'fiume'], it_, known)).toEqual(['fiume']);
  });

  it('accepts the lookup of a view that colours by the folded key only', () => {
    const known = map([['acqua', 'level2']]);
    const folded = (m: Map<string, WordState>, word: string) => m.get(foldWord(word, it_));
    expect(remainingNewWords(["l'acqua"], it_, known, folded)).toEqual(["l'acqua"]);
  });
});

describe('markRemainingBlockedReason', () => {
  it('allows a lesson in the active language', () => {
    expect(markRemainingBlockedReason(af, 'af')).toBeNull();
  });

  it('blocks a lesson in another language and names that language', () => {
    expect(markRemainingBlockedReason(LANGUAGES.de, 'af')).toContain('German');
  });
});
