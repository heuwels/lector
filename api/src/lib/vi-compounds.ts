import fs from 'fs';
import path from 'path';
import {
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
