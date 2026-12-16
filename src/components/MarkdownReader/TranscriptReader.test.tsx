import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LANGUAGES } from '@/lib/languages';
import { DEFAULT_PROSE_STYLE } from '@/lib/prose-style';
import TranscriptReader from './TranscriptReader';

const pack = LANGUAGES.af;

function render() {
  return renderToStaticMarkup(
    createElement(TranscriptReader, {
      segments: [
        { start: 65, end: 70, text: 'Die hond lees' },
        { start: 70, end: 75, text: 'die kat' },
      ],
      sourceUrl: 'https://example.com/video',
      pack,
      prose: DEFAULT_PROSE_STYLE,
      segmentation: null,
      knownWordsMap: new Map(),
      readings: null,
      annotationMode: 'off',
      highlightedPhrase: [],
      activeWord: null,
      activeSegmentIndex: null,
      onWordClick: () => {},
      onActivateWord: () => {},
      onClearPhrase: () => {},
      onSeek: () => {},
    }),
  );
}

describe('TranscriptReader timestamps', () => {
  it('keeps timestamp buttons out of a drag selection', () => {
    const html = render();
    const buttons = html.match(/<button[^>]*data-testid="transcript-timestamp"[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      const className = /class="([^"]*)"/.exec(button)?.[1] ?? '';
      expect(className.split(' ')).toContain('select-none');
    }
  });
});
