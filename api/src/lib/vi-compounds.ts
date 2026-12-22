import fs from 'fs';
import path from 'path';
import {
  clozeTokens,
  foldWord,
  makeWordSegmentation,
  type LanguageConfig,
  type WordSegmentation,
} from './languages';

const FILE = path.join(import.meta.dir, 'vi-compounds.txt');

let compounds: WordSegmentation | null | undefined;

/** Every Vietnamese word of two to four syllables, from gen-compounds-vi.py. */
export function vietnameseCompounds(): WordSegmentation | null {
  compounds ??= makeWordSegmentation(fs.readFileSync(FILE, 'utf8').trimEnd().split('\n'));
  return compounds;
}

/** Is this text with a space one word of the pack (vi: học sinh)? */
export function isCompoundWord(text: string, pack: LanguageConfig): boolean {
  return Boolean(
    pack.script.spacedCompounds && vietnameseCompounds()?.has(foldWord(text.trim(), pack)),
  );
}

/**
 * The tokens of a restored cloze row. A backup does not hold them, and the index
 * of a bank row counts words, not syllables. Null when the index does not match.
 */
export function restoredClozeTokens(
  row: { sentence: string; clozeWord: string; clozeIndex: number },
  pack: LanguageConfig,
): string | null {
  if (!pack.script.spacedCompounds) return null;
  const tokens = clozeTokens(row.sentence, pack, vietnameseCompounds());
  const bare = (text = '') => text.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
  const matches = bare(tokens[row.clozeIndex]) === bare(row.clozeWord);
  return matches ? JSON.stringify(tokens) : null;
}
