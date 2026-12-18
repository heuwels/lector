import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LANGUAGES } from '@/lib/languages';
import { DEFAULT_PROSE_STYLE } from '@/lib/prose-style';
import I18nProvider from '@/i18n/provider';
import ReaderArticle from './ReaderArticle';
import { markdownWordTokens } from './remaining-words';

const af = LANGUAGES.af;

// Every markdown part that ReaderArticle draws differently.
const FIXTURE = [
  '# Opskrif woord',
  '',
  'Die **hond** lees `kode` by [die skakel](https://example.com/versteek).',
  '',
  '- een *kat*',
  '- twee honde',
  '',
  '1. eerste item',
  '',
  '> Sy lag hard.',
  '',
  '| kolom | ander |',
  '| --- | --- |',
  '| sel | waarde |',
  '',
  '![prent beskrywing](https://example.com/prent.png)',
  '',
  '## Tweede opskrif',
  '',
  'Laaste sin.',
].join('\n');

function renderedWords(markdown: string): string[] {
  const html = renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(ReaderArticle, {
        content: markdown,
        pack: af,
        prose: DEFAULT_PROSE_STYLE,
        segmentation: null,
        knownWordsMap: new Map(),
        readings: null,
        annotationMode: 'off',
        highlightedPhrase: [],
        activeWord: null,
        onWordClick: () => {},
        onActivateWord: () => {},
        onClearPhrase: () => {},
      }),
    ),
  );
  return [...html.matchAll(/data-testid="reader-word"[^>]*>([^<]*)</g)].map((m) => m[1]);
}

describe('markdownWordTokens against ReaderArticle', () => {
  it('collects exactly the words that the reader draws as word cells', () => {
    const cells = renderedWords(FIXTURE);
    expect(cells.length).toBeGreaterThan(10);
    expect(markdownWordTokens(FIXTURE, af)).toEqual(cells);
  });
});
