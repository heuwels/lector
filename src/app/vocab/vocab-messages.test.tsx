import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import AnkiStatus from '@/components/AnkiStatus';
import PaginationControls from '@/components/VocabList/components/PaginationControls';
import { ankiFilters, stateFilters } from '@/components/VocabList/constants';
import I18nProvider from '@/i18n/provider';
import { getTranslator } from '@/i18n/translator';

// Each expected string is the text that the code built before the move to the
// message catalogue (#591).
describe('vocab messages', () => {
  const t = getTranslator('vocab');

  it('queues cards for the add-on', () => {
    expect(t('ankiExport.queued', { count: 1, cardType: 'basic' })).toBe(
      "Queued 1 basic card — they'll appear next time Anki syncs",
    );
    expect(t('ankiExport.queued', { count: 3, cardType: 'cloze' })).toBe(
      "Queued 3 cloze cards — they'll appear next time Anki syncs",
    );
    expect(t('ankiExport.queuedWithFailures', { queued: 1, failed: 2, error: 'Not found' })).toBe(
      'Queued 1 card, 2 failed (Not found)',
    );
    expect(t('ankiExport.queuedWithFailures', { queued: 0, failed: 1, error: 'x' })).toBe(
      'Queued 0 cards, 1 failed (x)',
    );
  });

  it('exports cards to a deck', () => {
    expect(
      t('ankiExport.exported', { count: 1, cardType: 'cloze', deck: 'Afrikaans::Cloze' }),
    ).toBe('Exported 1 cloze card to "Afrikaans::Cloze"');
    expect(t('ankiExport.exported', { count: 2, cardType: 'basic', deck: 'Afrikaans' })).toBe(
      'Exported 2 basic cards to "Afrikaans"',
    );
    expect(t('ankiExport.exportedWithFailures', { count: 1, cardType: 'basic', failed: 1 })).toBe(
      'Exported 1 basic cards, 1 failed',
    );
  });

  it('reports a sync, and names the imports only when there are some', () => {
    expect(t('ankiSync.done', { count: 1, upgraded: 0, imported: 0 })).toBe(
      'Synced 1 Anki card — upgraded 0.',
    );
    expect(t('ankiSync.done', { count: 1500, upgraded: 12, imported: 0 })).toBe(
      'Synced 1500 Anki cards — upgraded 12.',
    );
    expect(t('ankiSync.done', { count: 4, upgraded: 2, imported: 1 })).toBe(
      'Synced 4 Anki cards — upgraded 2, imported 1 from Anki.',
    );
  });

  it('counts the list and the selection', () => {
    expect(t('list.resultCount', { shown: 3, total: 1200, selected: 0 })).toBe('3 of 1200 entries');
    expect(t('list.resultCount', { shown: 3, total: 10, selected: 1 })).toBe(
      '3 of 10 entries (1 selected)',
    );
    expect(t('actions.exportToAnki', { count: 2 })).toBe('Export to Anki (2)');
    expect(t('actions.markAsKnown', { count: 0 })).toBe('Mark as Known (0)');
    expect(t('actions.delete', { count: 2 })).toBe('Delete (2)');
    expect(t('actions.confirmDelete', { count: 1 })).toBe(
      'Are you sure you want to delete 1 vocab entry?',
    );
    expect(t('actions.confirmDelete', { count: 2 })).toBe(
      'Are you sure you want to delete 2 vocab entries?',
    );
    expect(t('page.markedKnown', { count: 2 })).toBe('Marked 2 entries as known');
  });

  it('counts the words of the export dialog', () => {
    expect(t('exportModal.description', { count: 1 })).toBe('1 word selected. Choose a card type.');
    expect(t('exportModal.description', { count: 2 })).toBe(
      '2 words selected. Choose a card type.',
    );
    expect(t('exportModal.confirm', { count: 1 })).toBe('Export 1 card');
    expect(t('exportModal.confirm', { count: 2 })).toBe('Export 2 cards');
  });

  it('shows an Anki note id with no group separator', () => {
    expect(t('detail.syncedToAnkiNote', { noteId: 1718000000000 })).toBe(
      'Synced to Anki (Note #1718000000000)',
    );
    expect(t('ankiStatus.noteId', { noteId: 1718000000000 })).toBe('Anki Note ID: 1718000000000');
  });

  it('has a label for each filter in the constants', () => {
    expect(
      stateFilters.map((filter) =>
        filter.group ? t(`filters.state.${filter.value}`) : t(`states.${filter.value}`),
      ),
    ).toEqual([
      'All',
      'Learning',
      'New',
      'Level 1',
      'Level 2',
      'Level 3',
      'Level 4',
      'Known',
      'Ignored',
    ]);
    expect(ankiFilters.map((filter) => t(`filters.anki.${filter.labelKey}`))).toEqual([
      'Anki: all',
      'In Anki',
      'Not in Anki',
    ]);
  });
});

describe('vocab components', () => {
  it('renders the Anki status of a row', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <AnkiStatus pushedToAnki ankiNoteId={1718000000000} />
        <AnkiStatus pushedToAnki />
        <AnkiStatus pushedToAnki={false} />
      </I18nProvider>,
    );
    expect(html).toContain('title="Anki Note ID: 1718000000000"');
    expect(html).toContain('title="Pushed to Anki"');
    expect(html).toContain('>Synced</span>');
    expect(html).toContain('>Not synced</span>');
  });

  it('renders the page range and the page number', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <PaginationControls
          currentPage={2}
          pageCount={3}
          pageSize={50}
          totalItems={120}
          onPageChange={() => {}}
          onPageSizeChange={() => {}}
        />
      </I18nProvider>,
    );
    expect(html).toContain('aria-label="Vocabulary pagination"');
    expect(html).toContain('>Rows per page</label>');
    expect(html).toContain('>51–100 of 120</span>');
    expect(html).toContain('>Page 2 of 3</span>');
    expect(html).toContain('aria-label="Previous page"');
    expect(html).toContain('aria-label="Next page"');
  });
});
