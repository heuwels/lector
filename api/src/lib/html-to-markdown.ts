import { parseHTML } from 'linkedom';
import {
  countWords as countWordsForPack,
  foldWord,
  normalizeText,
  tokenizeWords,
  type LanguageConfig,
} from './languages';
import { analyseJapanese } from './ja-morphology';
import { vietnameseCompounds } from './vi-compounds';

/**
 * Simple HTML to Markdown converter for Readability output.
 * Handles common HTML elements that Readability produces.
 */
export function htmlToMarkdown(html: string): string {
  let markdown = html;

  markdown = markdown.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '');
  markdown = markdown.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '');
  markdown = stripRubyAnnotations(markdown);

  markdown = markdown.replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n');
  markdown = markdown.replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n');
  markdown = markdown.replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n');
  markdown = markdown.replace(/<h4[^>]*>([\s\S]*?)<\/h4>/gi, '\n#### $1\n');
  markdown = markdown.replace(/<h5[^>]*>([\s\S]*?)<\/h5>/gi, '\n##### $1\n');
  markdown = markdown.replace(/<h6[^>]*>([\s\S]*?)<\/h6>/gi, '\n###### $1\n');

  markdown = markdown.replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, '\n$1\n');
  markdown = markdown.replace(/<br\s*\/?>/gi, '\n');
  markdown = markdown.replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**');
  markdown = markdown.replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*');
  markdown = markdown.replace(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)');

  markdown = markdown.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, content) => {
    const lines = content.trim().split('\n');
    return '\n' + lines.map((line: string) => `> ${line.trim()}`).join('\n') + '\n';
  });

  markdown = markdown.replace(/<ul[^>]*>([\s\S]*?)<\/ul>/gi, (_, content) => {
    return '\n' + content.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n') + '\n';
  });

  markdown = markdown.replace(/<ol[^>]*>([\s\S]*?)<\/ol>/gi, (_, content) => {
    let counter = 0;
    return (
      '\n' +
      content.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_item: string, text: string) => {
        counter++;
        return `${counter}. ${text}\n`;
      }) +
      '\n'
    );
  });

  markdown = markdown.replace(
    /<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/gi,
    '\n```\n$1\n```\n',
  );
  markdown = markdown.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, '\n```\n$1\n```\n');
  markdown = markdown.replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`');
  markdown = markdown.replace(/<hr\s*\/?>/gi, '\n---\n');

  markdown = markdown.replace(/<figure[^>]*>([\s\S]*?)<\/figure>/gi, '\n$1\n');
  markdown = markdown.replace(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/gi, '*$1*\n');

  markdown = markdown.replace(/<img[^>]*src="([^"]*)"[^>]*alt="([^"]*)"[^>]*\/?>/gi, '![$2]($1)');
  markdown = markdown.replace(/<img[^>]*alt="([^"]*)"[^>]*src="([^"]*)"[^>]*\/?>/gi, '![$1]($2)');
  markdown = markdown.replace(/<img[^>]*src="([^"]*)"[^>]*\/?>/gi, '![]($1)');

  markdown = markdown.replace(/<[^>]+>/g, '');
  markdown = decodeHtmlEntities(markdown);

  markdown = markdown.replace(/\n{3,}/g, '\n\n');
  markdown = markdown.replace(/^\s+|\s+$/g, '');
  markdown = markdown.replace(/[ \t]+/g, ' ');
  markdown = markdown.replace(/ \n/g, '\n');

  // Text ingress (#289): NFC + invisible-char stripping so imported content
  // matches the dictionary and vocab keys byte-for-byte.
  return normalizeText(markdown);
}

// Ruby annotations: the reading (furigana, pinyin), the container of a second
// reading, and the brackets shown where ruby is not supported. They annotate
// the base text and are not part of it. Kept, a reading lands inline after its
// base (試験しけん) and the reader shows it as more words (#540).
const RUBY_ANNOTATIONS = 'rt, rp, rtc';

/** Removes the ruby annotations from a parsed document, keeping the base text. */
export function dropRubyAnnotations(document: ReturnType<typeof parseHTML>['document']): void {
  for (const node of Array.from(document.querySelectorAll(RUBY_ANNOTATIONS))) node.remove();
}

/**
 * The markup without its ruby annotations. This parses the markup instead of
 * matching tags: HTML lets `</rt>` and `</rp>` be left out and XHTML writes
 * `<rp/>`, so a pattern that pairs the tags can join two unrelated ones and
 * delete the text between them. Markup with no annotation is returned as is.
 */
function stripRubyAnnotations(html: string): string {
  if (!/<(rt|rp|rtc)\b/i.test(html)) return html;
  const { document } = parseHTML(`<!DOCTYPE html><html><body>${html}</body></html>`);
  dropRubyAnnotations(document);
  return document.body.innerHTML;
}

function decodeHtmlEntities(text: string): string {
  const entities: Record<string, string> = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&apos;': "'",
    '&nbsp;': ' ',
    '&ndash;': '\u2013',
    '&mdash;': '\u2014',
    '&lsquo;': '\u2018',
    '&rsquo;': '\u2019',
    '&ldquo;': '\u201C',
    '&rdquo;': '\u201D',
    '&hellip;': '\u2026',
    '&copy;': '©',
    '&reg;': '®',
    '&trade;': '™',
    '&euro;': '€',
    '&pound;': '£',
    '&yen;': '¥',
    '&cent;': '¢',
  };

  let result = text;
  for (const [entity, char] of Object.entries(entities)) {
    result = result.replace(new RegExp(entity, 'g'), char);
  }

  result = result.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(parseInt(code, 10)));
  result = result.replace(/&#x([0-9a-fA-F]+);/g, (_, code) =>
    String.fromCharCode(parseInt(code, 16)),
  );

  return result;
}

// Delegates to the per-pack seam in languages/tokenizer (#289): spaced
// scripts keep the historical whitespace count; unspaced CJK swaps in a real
// token count in Phase 4 without touching the callers here.
export function countWords(text: string, pack?: LanguageConfig): number {
  return countWordsForPack(text, pack);
}

/**
 * The lesson's segmentation vocabulary as a JSON string, or NULL (#289 4.2).
 *
 * Segmenting once at write time is the point: the reader cannot run a quality
 * segmenter, and re-running even ICU on every render wastes work. The stored
 * value is the DISTINCT word forms, so its size tracks the lesson's vocabulary
 * rather than its length — a long text with a small vocabulary stays small.
 *
 * Returns NULL for a spaced pack with no compounds. Whitespace is already an exact answer
 * there, and a list would be pure bloat. Callers store the NULL as-is; the
 * reader then falls back to `Intl.Segmenter`, so a missing value is never an
 * error.
 */
export function buildSegmentWords(text: string, pack?: LanguageConfig): string | null {
  if (pack?.script.spacedCompounds) {
    const compounds = tokenizeWords(normalizeText(text), pack, vietnameseCompounds())
      .filter((token) => /\s/.test(token.text))
      .map((token) => foldWord(token.text, pack));
    return compounds.length > 0 ? JSON.stringify([...new Set(compounds)]) : null;
  }
  if (pack?.script.kind !== 'cjk-unspaced') return null;
  const normalized = normalizeText(text);

  // Japanese takes a morphological analyser instead of ICU. ICU severs a kanji
  // stem from its okurigana, so 読んでいました becomes 読 | んで | いま | した and
  // the reader draws spans that match no dictionary headword. See
  // ja-morphology.ts. A null answer means the analyser is unavailable, and ICU
  // serves as it did before.
  const analysed =
    pack.code === 'ja' ? analyseJapanese(normalized)?.map((token) => token.surface) : undefined;

  const forms = new Set<string>();
  for (const form of analysed ?? tokenizeWords(normalized, pack).map((token) => token.text)) {
    // Single characters are the longest-match fallback anyway, so storing them
    // buys nothing and would dominate the list for a Chinese text.
    if (form.length > 1) forms.add(form);
  }
  if (forms.size === 0) return null;
  return JSON.stringify([...forms]);
}
