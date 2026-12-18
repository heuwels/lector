import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LANGUAGES } from '@/lib/languages';
import { DEFAULT_PROSE_STYLE } from '@/lib/prose-style';
import I18nProvider from '@/i18n/provider';
import TranscriptReader from './TranscriptReader';
import { READER_SKIP_ATTRIBUTE } from './utils';

const pack = LANGUAGES.af;

function render() {
  return renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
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
    ),
  );
}

describe('TranscriptReader timestamps', () => {
  it('names each timestamp button with its time', () => {
    const html = render();
    expect(html).toContain('title="Play from here"');
    expect(html).toContain('aria-label="Play from 1:05"');
    expect(html).toContain('aria-label="Look up hond"');
  });

  it('keeps timestamp buttons out of a drag selection', () => {
    const html = render();
    const buttons = html.match(/<button[^>]*data-testid="transcript-timestamp"[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      const className = /class="([^"]*)"/.exec(button)?.[1] ?? '';
      expect(className.split(' ')).toContain('select-none');
    }
  });

  it('marks each timestamp button as reader chrome, so a drag phrase leaves it out', () => {
    // select-none only covers the native selection. The phrase the reader looks
    // up comes from a Range walk (readableRangeText), which ignores user-select
    // and skips this marker instead (#629).
    const html = render();
    const buttons = html.match(/<button[^>]*data-testid="transcript-timestamp"[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      expect(button).toContain(`${READER_SKIP_ATTRIBUTE}=""`);
    }
  });
});
