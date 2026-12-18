import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import I18nProvider from '@/i18n/provider';
import { getTranslator } from '@/i18n/translator';
import type { Collection } from '@/lib/data-layer';
import CollectionCard from './index';

const NOW = new Date('2026-06-25T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

function render(overrides: Partial<Collection>): string {
  const collection = {
    id: 'c1',
    title: 'Die Storie',
    author: 'A. Writer',
    lessonCount: 1,
    avgProgress: 0,
    ...overrides,
  } as Collection;
  return renderToStaticMarkup(
    <I18nProvider>
      <CollectionCard collection={collection} />
    </I18nProvider>,
  );
}

const readDaysAgo = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();

describe('CollectionCard', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the time of the last read with the same English text as before', () => {
    expect(render({})).toContain('Not started');
    expect(render({ lastReadAt: readDaysAgo(0) })).toContain('Today');
    expect(render({ lastReadAt: readDaysAgo(1) })).toContain('Yesterday');
    expect(render({ lastReadAt: readDaysAgo(3) })).toContain('3 days ago');
    expect(render({ lastReadAt: readDaysAgo(8) })).toContain('1 weeks ago');
    expect(render({ lastReadAt: readDaysAgo(21) })).toContain('3 weeks ago');
    expect(render({ lastReadAt: readDaysAgo(45) })).toContain('1 months ago');
    expect(render({ lastReadAt: readDaysAgo(90) })).toContain('3 months ago');
  });

  it('shows the lesson count only for more than one lesson', () => {
    expect(render({ lessonCount: 1 })).not.toContain('lesson');
    expect(render({ lessonCount: 12 })).toContain('12 lessons');
  });

  it('shows the progress and the cover text', () => {
    const html = render({ avgProgress: 41.6, coverUrl: '/cover.png' });
    expect(html).toContain('42% complete');
    expect(html).toContain('alt="Cover of Die Storie"');
  });
});

describe('library messages with arguments', () => {
  const t = getTranslator('library');

  it('builds the collection summary as one message', () => {
    expect(t('collection.summary', { author: 'A. Writer', count: 1 })).toBe('A. Writer · 1 lesson');
    expect(t('collection.summary', { author: 'A. Writer', count: 3 })).toBe(
      'A. Writer · 3 lessons',
    );
    expect(
      t('collection.summaryWithCompleted', { author: 'A. Writer', count: 3, completed: 2 }),
    ).toBe('A. Writer · 3 lessons · 2 completed');
  });

  it('counts the items of a group', () => {
    expect(t('groups.itemCount', { count: 0 })).toBe('0 items');
    expect(t('groups.itemCount', { count: 1 })).toBe('1 item');
    expect(t('groups.itemCount', { count: 2 })).toBe('2 items');
  });

  it('groups the digits of a word count', () => {
    expect(t('fields.wordCount', { count: 1 })).toBe('1 words');
    expect(t('fields.wordCount', { count: 12345 })).toBe('12,345 words');
    expect(t('lessonRow.wordsWithProgress', { count: 1234, progress: 40 })).toBe(
      '1,234 words · 40%',
    );
  });

  it('keeps the quotation marks and the apostrophe of the source text', () => {
    expect(t('fileImport.audioUploadedWithDuration', { title: 'Praatjie', minutes: 12 })).toBe(
      '"Praatjie" uploaded — transcription started (~12 min of audio; usually transcribes in a few minutes)',
    );
    expect(t('groups.deleteConfirm', { name: 'Nuus' })).toBe(
      'Delete group "Nuus"? Collections in this group will become ungrouped.',
    );
    expect(t('youtubeImport.importing', { language: 'Afrikaans' })).toBe(
      'Importing “Afrikaans” transcript…',
    );
    expect(t('youtubeImport.description')).toContain("Imports a video's available transcript");
  });
});
