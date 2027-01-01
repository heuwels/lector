'use client';

import { Check, ChevronDown, ChevronUp, Loader2, RefreshCw, Trash, Upload } from 'lucide-react';
import { useState, useMemo, useCallback, useEffect } from 'react';
import { getPageCount, clampPage, paginate } from '@/lib/pagination';
import { SETTINGS_KEYS } from '@/app/settings/constants';
import VocabRow from './components/VocabRow';
import PaginationControls from './components/PaginationControls';
import {
  ASSISTANT_SOURCE_FILTER,
  ankiFilters,
  stateFilters,
  stateOrder,
  DEFAULT_PAGE_SIZE,
  PAGE_SIZE_OPTIONS,
  type AnkiFilter,
  type StateFilter,
} from './constants';
import { AnkiCardType, SortDirection, SortField, VocabListProps } from './types';
import { useActiveLanguage } from '@/utils/hooks';
import { Button, buttonVariants } from '../ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import OnboardingTip from '@/components/OnboardingTip';
import { useTranslations } from '@/i18n';
import { confirmDialog } from '@/lib/confirm';

export default function VocabList({
  entries,
  collections,
  onEntryClick,
  onExportToAnki,
  onMarkAsKnown,
  onSyncWithAnki,
  showAnkiOnboardingTip = false,
  onAnkiOnboardingTipDone,
  isLoading = false,
  onBulkDelete,
}: VocabListProps) {
  const t = useTranslations('vocab');

  // Filter state
  const [stateFilter, setStateFilter] = useState<StateFilter>('all');
  const [bookFilter, setBookFilter] = useState<string>('all');
  const [ankiFilter, setAnkiFilter] = useState<AnkiFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Sort state
  const [sortField, setSortField] = useState<SortField>('createdAt');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  // Pagination state. The full filtered/sorted set lives in memory; we render
  // only the current page so the DOM stays small for large vocabularies (#66).
  // The page-size choice persists to localStorage (matches the card-type pref).
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(() => {
    if (typeof window === 'undefined') return DEFAULT_PAGE_SIZE;
    const saved = Number(localStorage.getItem(SETTINGS_KEYS.VOCAB_PAGE_SIZE));
    return (PAGE_SIZE_OPTIONS as readonly number[]).includes(saved) ? saved : DEFAULT_PAGE_SIZE;
  });

  // Selection state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Action loading states
  const [isExporting, setIsExporting] = useState(false);
  const [isMarkingKnown, setIsMarkingKnown] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  // Export-to-Anki modal state. Card type pre-selects the user's last choice
  // (persisted to localStorage) so heavy Cloze users don't flip on every open.
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [cardType, setCardType] = useState<AnkiCardType>(() => {
    if (typeof window === 'undefined') return 'basic';
    const saved = localStorage.getItem('lector-anki-card-type');
    return saved === 'cloze' ? 'cloze' : 'basic';
  });
  const updateCardType = (next: AnkiCardType) => {
    setCardType(next);
    if (typeof window !== 'undefined') {
      localStorage.setItem('lector-anki-card-type', next);
    }
  };

  // Create a map of collectionId to title for display
  const bookTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    collections.forEach((c) => map.set(c.id, c.title));
    return map;
  }, [collections]);

  // Locale-aware sort for the active language (#289): bare localeCompare uses
  // the browser UI locale, which mis-collates ä/é/å and non-Latin scripts.
  const pack = useActiveLanguage();
  const collator = useMemo(() => new Intl.Collator(pack.script.bcp47), [pack]);

  // Filter and sort entries
  const filteredEntries = useMemo(() => {
    let result = [...entries];

    // Apply state filter
    if (stateFilter !== 'all') {
      if (stateFilter === 'learning') {
        // "Learning" includes new, level1-4 (not known or ignored)
        result = result.filter((e) => e.state !== 'known' && e.state !== 'ignored');
      } else {
        result = result.filter((e) => e.state === stateFilter);
      }
    }

    // Apply book filter
    if (bookFilter === ASSISTANT_SOURCE_FILTER) {
      result = result.filter((e) => e.source === 'assistant');
    } else if (bookFilter !== 'all') {
      result = result.filter((e) => e.bookId === bookFilter);
    }

    // Apply Anki sync filter
    if (ankiFilter !== 'all') {
      const wanted = ankiFilter === 'in-anki';
      result = result.filter((e) => e.pushedToAnki === wanted);
    }

    // Apply search filter
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase().trim();
      result = result.filter(
        (e) =>
          e.text.toLowerCase().includes(query) ||
          e.translation.toLowerCase().includes(query) ||
          e.sentence.toLowerCase().includes(query),
      );
    }

    // Apply sorting
    result.sort((a, b) => {
      let comparison = 0;

      switch (sortField) {
        case 'text':
          comparison = collator.compare(a.text, b.text);
          break;
        case 'createdAt':
          comparison = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
          break;
        case 'state':
          comparison = stateOrder[a.state] - stateOrder[b.state];
          break;
        case 'bookId':
          const titleA = a.bookId ? bookTitleMap.get(a.bookId) || '' : '';
          const titleB = b.bookId ? bookTitleMap.get(b.bookId) || '' : '';
          comparison = collator.compare(titleA, titleB);
          break;
      }

      return sortDirection === 'asc' ? comparison : -comparison;
    });

    return result;
  }, [
    entries,
    stateFilter,
    bookFilter,
    ankiFilter,
    searchQuery,
    sortField,
    sortDirection,
    bookTitleMap,
    collator,
  ]);

  // Pagination derivation: the visible slice of the filtered/sorted set.
  const pageCount = getPageCount(filteredEntries.length, pageSize);
  const paginatedEntries = useMemo(
    () => paginate(filteredEntries, currentPage, pageSize),
    [filteredEntries, currentPage, pageSize],
  );

  // Jump back to page 1 whenever the result set itself changes (new search or
  // filter). Sorting deliberately keeps the page — it's the same set reordered.
  useEffect(() => {
    setCurrentPage(1);
  }, [stateFilter, bookFilter, ankiFilter, searchQuery]);

  // Keep the current page valid when the page count shrinks (entries deleted,
  // page size raised) so the user is never stranded on an empty page.
  useEffect(() => {
    setCurrentPage((p) => clampPage(p, pageCount));
  }, [pageCount]);

  const handlePageSizeChange = useCallback((size: number) => {
    setPageSize(size);
    setCurrentPage(1);
    if (typeof window !== 'undefined') {
      localStorage.setItem(SETTINGS_KEYS.VOCAB_PAGE_SIZE, String(size));
    }
  }, []);

  // Handle selection
  const handleSelect = useCallback((id: string, selected: boolean) => {
    setSelectedIds((prev) => {
      const newSet = new Set(prev);
      if (selected) {
        newSet.add(id);
      } else {
        newSet.delete(id);
      }
      return newSet;
    });
  }, []);

  // The selection holds only rows on the visible page. A bulk action must
  // never touch a row that the user cannot see, so a new page, page size,
  // filter, search or sort drops the rows that left the page.
  useEffect(() => {
    setSelectedIds((prev) => {
      const visible = new Set(paginatedEntries.map((e) => e.id));
      const next = new Set([...prev].filter((id) => visible.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [paginatedEntries]);

  // The header checkbox selects or clears every row on the visible page.
  const handleSelectAll = useCallback(
    (selected: boolean) => {
      setSelectedIds(selected ? new Set(paginatedEntries.map((e) => e.id)) : new Set());
    },
    [paginatedEntries],
  );

  // Handle sort column click
  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  };

  // Sort indicator component
  const SortIndicator = ({ field }: { field: SortField }) => {
    if (sortField !== field) return null;
    return (
      <span className="ml-1">
        {sortDirection === 'asc' ? (
          <ChevronUp className="inline h-4 w-4" />
        ) : (
          <ChevronDown className="inline h-4 w-4" />
        )}
      </span>
    );
  };

  // Bulk action handlers. The export button opens a modal that confirms the
  // card type; the actual onExportToAnki call fires from the modal's Export
  // action so the user has a moment to switch Basic <-> Cloze.
  const openExportModal = () => {
    if (selectedIds.size === 0) return;
    setExportModalOpen(true);
  };
  const confirmExportToAnki = async () => {
    setExportModalOpen(false);
    setIsExporting(true);
    try {
      await onExportToAnki(Array.from(selectedIds), cardType);
      setSelectedIds(new Set());
    } finally {
      setIsExporting(false);
    }
  };

  const handleBulkDeleteButtonPressed = async () => {
    if (selectedIds.size === 0) return;

    const accepted = await confirmDialog({
      message: t('actions.confirmDelete', { count: selectedIds.size }),
      confirmLabel: t('actions.delete', { count: selectedIds.size }),
    });
    if (!accepted) return;

    setIsDeleting(true);
    try {
      await onBulkDelete(Array.from(selectedIds));
      setSelectedIds(new Set());
    } finally {
      setIsDeleting(false);
    }
  };

  const handleMarkAsKnown = async () => {
    if (selectedIds.size === 0) return;
    setIsMarkingKnown(true);
    try {
      await onMarkAsKnown(Array.from(selectedIds));
      setSelectedIds(new Set());
    } finally {
      setIsMarkingKnown(false);
    }
  };

  const handleSyncWithAnki = async () => {
    if (!onSyncWithAnki) return;
    onAnkiOnboardingTipDone?.();
    setIsSyncing(true);
    try {
      await onSyncWithAnki();
    } finally {
      setIsSyncing(false);
    }
  };

  const allSelected =
    paginatedEntries.length > 0 && paginatedEntries.every((e) => selectedIds.has(e.id));
  const pagePartlySelected = !allSelected && paginatedEntries.some((e) => selectedIds.has(e.id));
  const someSelected = selectedIds.size > 0;

  return (
    <div className="flex flex-col gap-4">
      {/* Filters and Search */}
      <div className="flex flex-wrap items-center gap-4">
        {/* Search */}
        <div className="min-w-[200px] flex-1">
          <input
            type="text"
            placeholder={t('filters.searchPlaceholder')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full rounded-lg border border-input bg-background px-4 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:ring-1 focus:ring-ring focus:outline-none"
          />
        </div>

        {/* State Filter */}
        <select
          value={stateFilter}
          onChange={(e) => setStateFilter(e.target.value as StateFilter)}
          className="rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground focus:border-ring focus:ring-1 focus:ring-ring focus:outline-none"
        >
          {stateFilters.map((filter) => (
            <option key={filter.value} value={filter.value}>
              {filter.group ? t(`filters.state.${filter.value}`) : t(`states.${filter.value}`)}
            </option>
          ))}
        </select>

        {/* Book Filter */}
        <select
          value={bookFilter}
          onChange={(e) => setBookFilter(e.target.value)}
          className="max-w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm text-ellipsis text-foreground focus:border-ring focus:ring-1 focus:ring-ring focus:outline-none"
        >
          <option value="all">{t('filters.allCollections')}</option>
          <option value={ASSISTANT_SOURCE_FILTER}>{t('filters.savedByAssistant')}</option>
          {collections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>

        {/* Anki sync filter */}
        <select
          value={ankiFilter}
          onChange={(e) => setAnkiFilter(e.target.value as AnkiFilter)}
          aria-label={t('filters.ankiLabel')}
          className="rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground focus:border-ring focus:ring-1 focus:ring-ring focus:outline-none"
        >
          {ankiFilters.map((filter) => (
            <option key={filter.value} value={filter.value}>
              {t(`filters.anki.${filter.labelKey}`)}
            </option>
          ))}
        </select>
      </div>

      {/* Bulk Actions */}
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={openExportModal} disabled={!someSelected || isExporting}>
          {isExporting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {t('actions.exporting')}
            </>
          ) : (
            <>
              <Upload className="h-4 w-4" />
              {t('actions.exportToAnki', { count: selectedIds.size })}
            </>
          )}
        </Button>

        <Button onClick={handleMarkAsKnown} disabled={!someSelected || isMarkingKnown}>
          {isMarkingKnown ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {t('actions.updating')}
            </>
          ) : (
            <>
              <Check className="h-4 w-4" />
              {t('actions.markAsKnown', { count: selectedIds.size })}
            </>
          )}
        </Button>
        <Button
          onClick={handleBulkDeleteButtonPressed}
          variant="destructive"
          disabled={!someSelected || isDeleting}
        >
          {isDeleting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {t('actions.deleting')}
            </>
          ) : (
            <>
              <Trash className="h-4 w-4" />
              {t('actions.delete', { count: selectedIds.size })}
            </>
          )}
        </Button>

        <div className="flex-1" />

        {onSyncWithAnki && (
          <div className="relative">
            <Button
              onClick={handleSyncWithAnki}
              disabled={isSyncing}
              className={
                showAnkiOnboardingTip
                  ? 'relative z-[60] ring-2 ring-[var(--gold-strong)] ring-offset-2 ring-offset-background'
                  : undefined
              }
              data-testid="sync-with-anki"
            >
              {isSyncing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {t('actions.syncing')}
                </>
              ) : (
                <>
                  <RefreshCw className="h-4 w-4" />
                  {t('actions.syncWithAnki')}
                </>
              )}
            </Button>
            {showAnkiOnboardingTip && onAnkiOnboardingTipDone && (
              <OnboardingTip
                title={t('ankiTip.title')}
                body={t('ankiTip.body')}
                onDismiss={onAnkiOnboardingTipDone}
                testId="post-onboarding-anki-tip"
                className="absolute top-[calc(100%+0.75rem)] right-0"
              />
            )}
          </div>
        )}
      </div>

      {/* Results count — the filtered total (the page footer shows the visible
          range). The page count itself is paginated below. */}
      <div className="text-sm text-muted-foreground">
        {t('list.resultCount', {
          shown: filteredEntries.length,
          total: entries.length,
          selected: selectedIds.size,
        })}
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-left">
          <thead className="bg-muted">
            <tr>
              <th className="w-12 px-4 py-3">
                <input
                  type="checkbox"
                  checked={allSelected}
                  ref={(el) => {
                    if (el) el.indeterminate = pagePartlySelected;
                  }}
                  onChange={(e) => handleSelectAll(e.target.checked)}
                  aria-label={t('list.selectAll')}
                  className="h-4 w-4 rounded border-input text-primary focus:ring-ring"
                />
              </th>
              <th
                className="cursor-pointer px-4 py-3 text-sm font-semibold text-foreground hover:text-foreground"
                onClick={() => handleSort('text')}
              >
                {t('list.wordPhrase')}
                <SortIndicator field="text" />
              </th>
              <th className="px-4 py-3 text-sm font-semibold text-foreground">
                {t('list.translation')}
              </th>
              <th
                className="cursor-pointer px-4 py-3 text-center text-sm font-semibold text-foreground hover:text-foreground"
                onClick={() => handleSort('state')}
              >
                {t('list.state')}
                <SortIndicator field="state" />
              </th>
              <th
                className="cursor-pointer px-4 py-3 text-sm font-semibold text-foreground hover:text-foreground"
                onClick={() => handleSort('bookId')}
              >
                {t('list.source')}
                <SortIndicator field="bookId" />
              </th>
              <th
                className="cursor-pointer px-4 py-3 text-sm font-semibold text-foreground hover:text-foreground"
                onClick={() => handleSort('createdAt')}
              >
                {t('list.dateAdded')}
                <SortIndicator field="createdAt" />
              </th>
              <th className="px-4 py-3 text-sm font-semibold text-foreground">{t('list.anki')}</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={7} className="px-4 py-12 text-center">
                  <div className="flex flex-col items-center gap-3">
                    <Loader2 className="h-8 w-8 animate-spin text-primary" />
                    <span className="text-muted-foreground">{t('list.loading')}</span>
                  </div>
                </td>
              </tr>
            ) : filteredEntries.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-12 text-center text-muted-foreground">
                  {entries.length === 0 ? t('list.empty') : t('list.noMatch')}
                </td>
              </tr>
            ) : (
              paginatedEntries.map((entry) => (
                <VocabRow
                  key={entry.id}
                  entry={entry}
                  bookTitle={entry.bookId ? bookTitleMap.get(entry.bookId) : undefined}
                  isSelected={selectedIds.has(entry.id)}
                  onSelect={handleSelect}
                  onClick={onEntryClick}
                />
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination — hidden while loading and when there are no results. */}
      {!isLoading && filteredEntries.length > 0 && (
        <PaginationControls
          currentPage={currentPage}
          pageCount={pageCount}
          pageSize={pageSize}
          totalItems={filteredEntries.length}
          onPageChange={setCurrentPage}
          onPageSizeChange={handlePageSizeChange}
        />
      )}

      {/* Export-to-Anki modal */}
      <Dialog open={exportModalOpen} onOpenChange={setExportModalOpen}>
        <DialogContent className="max-w-md rounded-xl p-6">
          <DialogTitle className="mb-1">{t('exportModal.title')}</DialogTitle>
          <DialogDescription className="mb-5">
            {t('exportModal.description', { count: selectedIds.size })}
          </DialogDescription>

          <div className="mb-6 grid grid-cols-2 gap-3">
            <button
              type="button"
              data-testid="anki-card-type-basic"
              aria-pressed={cardType === 'basic'}
              onClick={() => updateCardType('basic')}
              className={`rounded-lg border p-4 text-left transition-colors ${
                cardType === 'basic'
                  ? 'border-primary bg-[var(--primary-soft)] ring-2 ring-primary'
                  : 'border-border hover:border-foreground/30'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">{t('exportModal.basic')}</span>
                {cardType === 'basic' && <Check className="h-4 w-4 text-primary" strokeWidth={3} />}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {t('exportModal.basicDescription')}
              </p>
            </button>

            <button
              type="button"
              data-testid="anki-card-type-cloze"
              aria-pressed={cardType === 'cloze'}
              onClick={() => updateCardType('cloze')}
              className={`rounded-lg border p-4 text-left transition-colors ${
                cardType === 'cloze'
                  ? 'border-primary bg-[var(--primary-soft)] ring-2 ring-primary'
                  : 'border-border hover:border-foreground/30'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">{t('exportModal.cloze')}</span>
                {cardType === 'cloze' && <Check className="h-4 w-4 text-primary" strokeWidth={3} />}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {t('exportModal.clozeDescription')}
              </p>
            </button>
          </div>

          <div className="flex justify-end gap-2">
            <DialogClose className={buttonVariants({ variant: 'ghost' })}>
              {t('exportModal.cancel')}
            </DialogClose>
            <Button type="button" data-testid="anki-export-confirm" onClick={confirmExportToAnki}>
              {t('exportModal.confirm', { count: selectedIds.size })}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
