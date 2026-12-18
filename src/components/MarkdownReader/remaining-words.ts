import { fromMarkdown } from 'mdast-util-from-markdown';
import {
  foldWord,
  lookupByVocabKeys,
  tokenizeWords,
  type LanguageConfig,
  type WordSegmentation,
} from '@/lib/languages';
import type { WordState } from '@/types';
import { languageName } from '@/i18n/language-names';
import { getTranslator } from '@/i18n/translator';

interface MarkdownNode {
  type: string;
  value?: string;
  children?: MarkdownNode[];
}

// ReaderArticle draws word cells only inside these blocks, and in every
// descendant of them. Headings and image alt text stay plain text.
const WORD_BLOCKS = new Set(['paragraph', 'listItem']);
const TEXT_LEAVES = new Set(['text', 'inlineCode', 'code']);

/** The word tokens that ReaderArticle renders as word cells, in document order. */
export function markdownWordTokens(
  markdown: string,
  pack: LanguageConfig,
  segmentation?: WordSegmentation | null,
): string[] {
  const tokens: string[] = [];
  const visit = (node: MarkdownNode, inBlock: boolean) => {
    const inside = inBlock || WORD_BLOCKS.has(node.type);
    if (inside && TEXT_LEAVES.has(node.type) && node.value) {
      for (const token of tokenizeWords(node.value, pack, segmentation)) tokens.push(token.text);
    }
    for (const child of node.children ?? []) visit(child, inside);
  };
  visit(fromMarkdown(markdown) as MarkdownNode, false);
  return tokens;
}

/** The word tokens of plain transcript lines, in order. */
export function plainWordTokens(
  lines: readonly string[],
  pack: LanguageConfig,
  segmentation?: WordSegmentation | null,
): string[] {
  return lines.flatMap((line) =>
    tokenizeWords(line, pack, segmentation).map((token) => token.text),
  );
}

export type WordStateLookup = (
  map: Map<string, WordState>,
  word: string,
  pack: LanguageConfig,
) => WordState | undefined;

/**
 * Unique folded keys of the tokens that render as new: no saved state, or
 * state `new`. `lookup` must be the lookup that colours the view.
 */
export function remainingNewWords(
  tokens: readonly string[],
  pack: LanguageConfig,
  knownWords: Map<string, WordState>,
  lookup: WordStateLookup = lookupByVocabKeys,
): string[] {
  const keys = new Set<string>();
  for (const token of tokens) {
    const key = foldWord(token, pack);
    if (!key || keys.has(key)) continue;
    const state = lookup(knownWords, token, pack);
    if (state === undefined || state === 'new') keys.add(key);
  }
  return [...keys];
}

/**
 * Why the control is unusable, or null. The reader loads and writes the map
 * of the active language, so a lesson in another language must not write it.
 */
export function markRemainingBlockedReason(
  lessonPack: LanguageConfig,
  activeLanguage: string,
): string | null {
  if (lessonPack.code === activeLanguage) return null;
  return getTranslator('reader.markRemaining')('wrongLanguage', {
    language: languageName(lessonPack.code),
  });
}
