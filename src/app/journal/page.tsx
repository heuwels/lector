'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Loader2, Plus, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { confirmDialog } from '@/lib/confirm';
import {
  type JournalEntry,
  deleteJournalEntry,
  getActiveLanguage,
  getJournalEntries,
  getSetting,
  submitJournalForCorrection,
  updateJournalRevision,
} from '@/lib/data-layer';
import { bounceToLogin, bounceToSubscribe } from '@/lib/api-base';
import { activeTenantId } from '@/lib/language-cache';
import { listLocalDrafts, removeLocalDraft, writeLocalDraft } from '@/lib/journal-local-draft';
import { Button } from '@/components/ui/button';
import PageHeader from '@/components/PageHeader';
import { useTranslations } from '@/i18n';
import { useActiveLanguage } from '@/utils/hooks';
import { countTypedWords } from '@/lib/languages';
import { dateStringInTimeZone, isValidTimeZone } from '@/lib/dates';
import { entryLabel, firstLine, isEditableDraft, newEntryId } from './utils';
import { DraftPipeline, type Draft, type PipelineStatus } from './save-pipeline';
import { journalDraftTransport } from './draft-transport';
import CritiquePanel from './components/CritiquePanel';
import CorrectionView from './components/CorrectionView';
import EntrySidebar from './components/EntrySidebar';
import NotebookPage, { type JournalFace } from './components/NotebookPage';
import RevisionPanel from './components/RevisionPanel';
import SaveState, { failureText } from './components/SaveState';

function todayKey(timeZone: string): string {
  return dateStringInTimeZone(new Date(), timeZone);
}

/** The message key of the note that shows after a device copy returns to the editor. */
type RestoredNotice = 'restoredNotice' | 'restoredNewNotice';

function facesFor(entry: JournalEntry | null, composing: boolean): JournalFace[] {
  if (composing || !entry || entry.corrections === null) return ['writing'];
  // A draft with a correction (only a restore makes one) has no revision step.
  if (entry.status === 'draft') return ['writing', 'corrections', 'critique'];
  return ['writing', 'corrections', 'critique', 'revision'];
}

export default function JournalPage() {
  const t = useTranslations('journal.page');
  const tSidebar = useTranslations('journal.sidebar');
  const activeLang = useActiveLanguage();
  const [bodyText, setBodyText] = useState('');
  const [titleText, setTitleText] = useState('');
  // The server entry the editor writes to, or null before the first save of a new page.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isSavingEntry, setIsSavingEntry] = useState(false);
  const [isCorrecting, setIsCorrecting] = useState(false);
  const [isSavingRevision, setIsSavingRevision] = useState(false);
  const [saveStatus, setSaveStatus] = useState<PipelineStatus>({ state: 'idle' });
  const [keptOnDevice, setKeptOnDevice] = useState(true);
  const [notice, setNotice] = useState<RestoredNotice | null>(null);
  const [revisionStatus, setRevisionStatus] = useState<string | null>(null);
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [activeId, setActiveId] = useState<string | 'new' | null>('new');
  const [face, setFace] = useState<JournalFace>('writing');
  const [revisionText, setRevisionText] = useState('');
  // The saved timezone setting decides the day, as on the server. The device zone is the fallback.
  const [timeZone, setTimeZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  // One save pipeline per page (see save-pipeline.ts). Null when no page is open for writing.
  const pipelineRef = useRef<DraftPipeline | null>(null);
  // The device-copy key of the open page: its entry id, chosen here for a new page.
  const pageKeyRef = useRef<string | null>(null);
  // True once the learner types. The first list load then leaves the editor alone.
  const typedRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const editorOpen = activeId === 'new' || (activeId !== null && editingId === activeId);
  const selected = entries.find((entry) => entry.id === activeId) ?? null;
  const selectedIndex = selected ? entries.findIndex((entry) => entry.id === selected.id) : -1;
  const faces = facesFor(selected, activeId === 'new');
  const wordCount = countTypedWords(bodyText, activeLang);
  const entryDate = selected?.entryDate ?? todayKey(timeZone);
  /** The header text when the learner has not written a title. */
  const fallbackTitle = (body: string, composing: boolean): string => {
    const line = firstLine(body);
    if (line) return line;
    return composing ? t('newPageTitle') : t('untitled');
  };
  const titlePlaceholder = fallbackTitle(bodyText, true);
  const title = editorOpen
    ? titleText
    : selected
      ? entryLabel(selected) || fallbackTitle(selected.body, false)
      : t('untitled');

  const refresh = async () => {
    const nextEntries = await getJournalEntries(200);
    // A failed load answers with an error object, not a list. Keep the old list.
    if (!Array.isArray(nextEntries)) return entries;
    setEntries(nextEntries);
    return nextEntries;
  };

  /** Write the device copy of the open page. */
  const keepOnDevice = (pipeline: DraftPipeline, draft: Draft) => {
    const tenant = activeTenantId();
    const page = pageKeyRef.current;
    if (!tenant || !page) return;
    setKeptOnDevice(
      writeLocalDraft(tenant, {
        page,
        entryId: pipeline.entryId,
        language: getActiveLanguage(),
        text: draft.text,
        title: draft.title,
        baseUpdatedAt: pipeline.updatedAt,
        savedAt: Date.now(),
      }),
    );
  };

  /** Stop writing to the open page. Its last edit still goes to the server. */
  const leavePage = (options: { send: boolean } = { send: true }) => {
    const previous = pipelineRef.current;
    if (previous) {
      if (options.send) void previous.flush();
      previous.dispose();
    }
    pipelineRef.current = null;
    pageKeyRef.current = null;
  };

  type PageSpec = { entry: JournalEntry | null; id: string; baseUpdatedAt: string | null };

  /** Make the pipeline for a page and make it current. Sets no React state. */
  const attachPage = (page: PageSpec): DraftPipeline => {
    leavePage();
    const pageKey = page.id;
    const pipeline: DraftPipeline = new DraftPipeline({
      transport: journalDraftTransport,
      entryId: page.entry ? page.entry.id : null,
      newEntryId: page.entry ? undefined : page.id,
      updatedAt: page.baseUpdatedAt,
      saved: page.entry ? { text: page.entry.body, title: page.entry.title ?? '' } : null,
      onStatus: (status) => {
        if (pipelineRef.current === pipeline) setSaveStatus(status);
      },
      onEntryCreated: (id) => {
        if (pipelineRef.current !== pipeline) return;
        void refresh().then(() => {
          if (pipelineRef.current !== pipeline) return;
          setEditingId(id);
          setActiveId((active) => (active === 'new' ? id : active));
        });
      },
      onSaved: ({ entryId, updatedAt, latest }) => {
        const tenant = activeTenantId();
        if (tenant) {
          if (latest) {
            removeLocalDraft(tenant, pageKey);
          } else {
            // Newer text waits: keep it, now based on the copy the server has.
            writeLocalDraft(tenant, {
              page: pageKey,
              entryId,
              language: getActiveLanguage(),
              text: pipeline.draft.text,
              title: pipeline.draft.title,
              baseUpdatedAt: updatedAt,
              savedAt: Date.now(),
            });
          }
        }
        if (latest && pipelineRef.current === pipeline) void refresh();
      },
    });
    pipelineRef.current = pipeline;
    pageKeyRef.current = pageKey;
    return pipeline;
  };

  /** Open a page for writing: an editable draft, or a new page with a fresh id. */
  const startPage = (page: PageSpec): DraftPipeline => {
    const pipeline = attachPage(page);
    setSaveStatus({ state: 'idle' });
    setEditingId(page.entry ? page.entry.id : null);
    return pipeline;
  };

  const startNewPage = (id = newEntryId()) => startPage({ entry: null, id, baseUpdatedAt: null });

  /**
   * Put a device copy back in the editor, newest first. True when one was put
   * back. Copies the server already holds are deleted.
   */
  const restoreFromDevice = (list: JournalEntry[]): boolean => {
    const tenant = activeTenantId();
    if (!tenant) return false;
    const language = getActiveLanguage();
    for (const copy of listLocalDrafts(tenant)) {
      if (copy.language !== language) continue;
      const entry = list.find((item) => item.id === copy.page) ?? null;
      const serverHasIt =
        entry !== null && entry.body === copy.text && (entry.title ?? '') === copy.title.trim();
      if (!copy.text.trim() || serverHasIt) {
        removeLocalDraft(tenant, copy.page);
        continue;
      }
      // The learner already writes on a new page. Keep the copy for the next visit.
      if (typedRef.current) return false;

      let pipeline: DraftPipeline;
      if (entry && isEditableDraft(entry)) {
        setActiveId(entry.id);
        pipeline = startPage({
          entry,
          id: entry.id,
          baseUpdatedAt: copy.baseUpdatedAt ?? entry.updatedAt,
        });
        setNotice('restoredNotice');
      } else if (!entry && copy.entryId === null) {
        // The page never reached the server, or its create answer was lost.
        // The create sends the same id, so it cannot make a second entry.
        setActiveId('new');
        pipeline = startNewPage(copy.page);
        setNotice('restoredNotice');
      } else {
        // Finished, corrected, or deleted: never write over it. Use a new page.
        removeLocalDraft(tenant, copy.page);
        setActiveId('new');
        pipeline = startNewPage();
        setNotice('restoredNewNotice');
      }
      setFace('writing');
      setRevisionText('');
      setBodyText(copy.text);
      setTitleText(copy.title);
      const draft = { text: copy.text, title: copy.title };
      keepOnDevice(pipeline, draft);
      pipeline.edit(draft);
      return true;
    }
    return false;
  };

  const pageNav = useRef({ goOlder: () => {}, goNewer: () => {} });

  const flash = (setter: (value: string | null) => void, message: string) => {
    setter(message);
    setTimeout(() => setter(null), 2000);
  };

  const handleNewEntry = () => {
    startNewPage();
    setBodyText('');
    setTitleText('');
    setNotice(null);
    setActiveId('new');
    setFace('writing');
    setRevisionText('');
  };

  const openEntry = (entry: JournalEntry) => {
    // The page that is open already: the editor holds newer text than the list.
    if (pipelineRef.current && entry.id === pipelineRef.current.entryId) {
      setActiveId(entry.id);
      setFace('writing');
      return;
    }
    setActiveId(entry.id);
    setFace('writing');
    setNotice(null);
    if (isEditableDraft(entry)) {
      startPage({ entry, id: entry.id, baseUpdatedAt: entry.updatedAt });
      setBodyText(entry.body);
      setTitleText(entry.title ?? '');
      setRevisionText('');
    } else {
      leavePage();
      setEditingId(null);
      setSaveStatus({ state: 'idle' });
      setBodyText('');
      setTitleText('');
      setRevisionText(entry.revision ?? '');
    }
  };

  const handleEdit = (text: string, nextTitle: string) => {
    typedRef.current = true;
    setBodyText(text);
    setTitleText(nextTitle);
    const pipeline = pipelineRef.current ?? startNewPage();
    const draft = { text, title: nextTitle };
    // The device copy first, so no failure or redirect can lose the words.
    keepOnDevice(pipeline, draft);
    pipeline.edit(draft);
  };

  const handleBodyChange = (text: string) => handleEdit(text, titleText);
  const handleTitleChange = (text: string) => handleEdit(bodyText, text);

  useEffect(() => {
    // The empty new page the editor shows first. The state already says so.
    if (!pipelineRef.current) attachPage({ entry: null, id: newEntryId(), baseUpdatedAt: null });
    // React runs this effect twice in development. Only the live run may act.
    let cancelled = false;
    void (async () => {
      const nextEntries = await refresh();
      if (cancelled) return;
      if (restoreFromDevice(nextEntries)) return;
      // Text typed before the list arrived stays where it is (#616).
      if (typedRef.current) return;
      if (nextEntries.length > 0) openEntry(nextEntries[0]);
    })();
    // Save on the way out. A hidden tab on a phone often never comes back.
    const onExit = () => pipelineRef.current?.flushForExit();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onExit();
    };
    window.addEventListener('pagehide', onExit);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      window.removeEventListener('pagehide', onExit);
      document.removeEventListener('visibilitychange', onVisibility);
      // A move to another route: send the last edit, then let go of the page.
      leavePage();
    };
    // Mount only: the handlers read refs, never render-time state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRetry = () => {
    void pipelineRef.current?.flush();
  };

  const handleConflict = async (choice: 'mine' | 'theirs') => {
    const pipeline = pipelineRef.current;
    if (!pipeline) return;
    const server = await pipeline.resolveConflict(choice);
    if (server && pipelineRef.current === pipeline) {
      setBodyText(server.text);
      setTitleText(server.title);
    }
  };

  /** Save the newest text and finish the page. Returns the id, or null on failure. */
  const saveEntry = async (): Promise<string | null> => {
    const pipeline = pipelineRef.current;
    if (!pipeline) return null;
    const result = await pipeline.finish();
    if (!result.ok) {
      // The action bar shows the reason. A plan limit also shows its own prompt.
      if (result.failure && result.failure.kind !== 'plan-limit') {
        toast.error(failureText(result.failure, keptOnDevice));
      }
      return null;
    }
    const next = await refresh();
    const saved = next.find((entry) => entry.id === result.id);
    if (pipelineRef.current === pipeline) leavePage({ send: false });
    setEditingId(null);
    setSaveStatus({ state: 'idle' });
    setActiveId(result.id);
    setFace('writing');
    if (saved) setRevisionText(saved.revision ?? '');
    return result.id;
  };

  const handleSave = async () => {
    setIsSavingEntry(true);
    try {
      await saveEntry();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('saveFailed'));
    } finally {
      setIsSavingEntry(false);
    }
  };

  /** Ask the model for a correction of a saved entry and open the corrections face. */
  const correctEntry = async (id: string) => {
    setIsCorrecting(true);
    try {
      const result = await submitJournalForCorrection(id);
      const next = await refresh();
      const fromServer = next.find((entry) => entry.id === id);
      const fallback = fromServer ?? entries.find((entry) => entry.id === id);
      if (!fallback) return;
      const updated =
        fromServer && fromServer.corrections !== null
          ? fromServer
          : {
              ...fallback,
              status: 'submitted' as const,
              correctedBody: result.correctedBody,
              corrections: result.corrections,
              critique: result.critique,
            };
      setEntries((prev) => prev.map((entry) => (entry.id === id ? updated : entry)));
      setRevisionText(updated.revision ?? '');
      setFace(updated.corrections ? 'corrections' : 'writing');
    } catch (err) {
      if ((err as { status?: number }).status !== 429) {
        toast.error(err instanceof Error ? err.message : t('correctionFailed'));
      }
    } finally {
      setIsCorrecting(false);
    }
  };

  const handleCorrect = async () => {
    if (selected) await correctEntry(selected.id);
  };

  /** Save the page, then send it straight for correction. */
  const handleSaveAndCorrect = async () => {
    setIsSavingEntry(true);
    let id: string | null = null;
    try {
      id = await saveEntry();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('saveFailed'));
    } finally {
      setIsSavingEntry(false);
    }
    if (id) await correctEntry(id);
  };

  const handleSaveRevision = async () => {
    if (!selected) return;
    setIsSavingRevision(true);
    try {
      const res = await updateJournalRevision(selected.id, revisionText);
      if (!res.ok) {
        if (res.status !== 429) toast.error(t('saveFailed'));
        return;
      }
      await refresh();
      flash(setRevisionStatus, t('revisionSaved'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('saveFailed'));
    } finally {
      setIsSavingRevision(false);
    }
  };

  const handleDelete = async (id: string) => {
    const accepted = await confirmDialog({
      message: t('deleteConfirm'),
      confirmLabel: tSidebar('deleteEntry'),
    });
    if (!accepted) return;
    try {
      const editingThis = pipelineRef.current?.entryId === id;
      if (editingThis) {
        // Do not send the last edit of a page that is about to go, and do not
        // keep its device copy: a later visit must not bring it back.
        const tenant = activeTenantId();
        const page = pageKeyRef.current;
        leavePage({ send: false });
        if (tenant && page) removeLocalDraft(tenant, page);
      }
      await deleteJournalEntry(id);
      const next = await refresh();
      if (editingThis || activeId === id) {
        if (next[0]) openEntry(next[0]);
        else handleNewEntry();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('deleteFailed'));
    }
  };

  const goOlder = () => {
    if (activeId === 'new') {
      if (entries[0]) openEntry(entries[0]);
      return;
    }
    if (selectedIndex >= 0 && selectedIndex < entries.length - 1) {
      openEntry(entries[selectedIndex + 1]);
    }
  };

  const goNewer = () => {
    if (activeId === 'new') return;
    if (selectedIndex > 0) openEntry(entries[selectedIndex - 1]);
  };

  pageNav.current = { goOlder, goNewer };

  useEffect(() => {
    let cancelled = false;
    void getSetting<string>('timezone')
      .catch(() => undefined)
      .then((saved) => {
        if (!cancelled && saved && isValidTimeZone(saved)) setTimeZone(saved);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        pageNav.current.goOlder();
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        pageNav.current.goNewer();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const canPrev =
    activeId === 'new'
      ? entries.length > 0
      : selectedIndex >= 0 && selectedIndex < entries.length - 1;
  const canNext = activeId !== 'new' && selectedIndex > 0;

  const showEditor = editorOpen;
  const showUncorrected =
    selected !== null && selected.status === 'submitted' && selected.corrections === null;
  const currentFace = faces.includes(face) ? face : 'writing';

  // Grow the textarea with its text so the whole page scrolls, never the
  // textarea alone. A textarea that scrolls inside itself slides the words
  // off the ruled lines behind it.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    // scrollHeight includes the available space in the flex layout. Recompute
    // it when the viewport shrinks or the text wraps onto a different line.
    const resize = () => {
      el.style.minHeight = '0px';
      el.style.minHeight = `${el.scrollHeight}px`;
    };
    resize();
    window.addEventListener('resize', resize);
    // The sidebar can change the width of the editor without a window resize.
    // Watch the width only: a change of minHeight changes the height, so a
    // height check would start the observer again.
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      resize();
    });
    observer.observe(el);
    return () => {
      window.removeEventListener('resize', resize);
      observer.disconnect();
    };
  }, [bodyText, showEditor, currentFace]);

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col px-4 py-8 pb-24 sm:px-6 sm:pb-8 lg:h-dvh lg:px-8">
      <PageHeader title={t('heading')}>
        <Button onClick={handleNewEntry}>
          <Plus className="h-4 w-4" />
          {t('newEntry')}
        </Button>
      </PageHeader>

      <div className="flex min-h-0 flex-1 flex-col gap-4 lg:flex-row lg:items-stretch">
        <EntrySidebar
          entries={entries}
          activeId={typeof activeId === 'string' && activeId !== 'new' ? activeId : null}
          composing={activeId === 'new'}
          onSelect={openEntry}
          onDelete={handleDelete}
        />

        <NotebookPage
          title={title}
          titlePlaceholder={titlePlaceholder}
          onTitleChange={editorOpen ? handleTitleChange : undefined}
          entryDate={entryDate}
          faces={faces}
          face={currentFace}
          onFaceChange={setFace}
          canPrev={canPrev}
          canNext={canNext}
          onPrev={goOlder}
          onNext={goNewer}
        >
          {showEditor && currentFace === 'writing' && (
            <div className="flex h-full min-h-[24rem] flex-col">
              {notice && (
                <div
                  role="status"
                  data-testid="journal-restored-notice"
                  className="mx-5 mb-2 flex items-start justify-between gap-3 rounded-md border border-[var(--lip)] bg-accent px-3 py-2 text-sm"
                >
                  <span>{t(notice)}</span>
                  <Button size="xs" variant="ghost" onClick={() => setNotice(null)}>
                    {t('closeNotice')}
                  </Button>
                </div>
              )}
              <textarea
                ref={textareaRef}
                value={bodyText}
                onChange={(event) => handleBodyChange(event.target.value)}
                placeholder={t('bodyPlaceholder', { language: activeLang.native })}
                className="flex-1 resize-none overflow-hidden bg-transparent px-5 py-1 font-reading text-base leading-8 text-foreground placeholder:text-muted-foreground focus:outline-none"
                disabled={isSavingEntry || isCorrecting}
                autoFocus
              />
              <div className="journal-actions sticky bottom-16 z-10 -ml-12 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--lip)] bg-card py-3 pr-5 pl-[4.25rem] sm:-ml-16 sm:pl-[5.25rem] md:bottom-0">
                <div
                  className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground"
                  data-testid="journal-save-state"
                >
                  <span>{t('wordCount', { count: wordCount })}</span>
                  <SaveState
                    status={saveStatus}
                    keptOnDevice={keptOnDevice}
                    onRetry={handleRetry}
                    onSignIn={bounceToLogin}
                    onBilling={bounceToSubscribe}
                    onLoadTheirs={() => void handleConflict('theirs')}
                    onKeepMine={() => void handleConflict('mine')}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    onClick={handleSave}
                    disabled={isSavingEntry || isCorrecting || !bodyText.trim()}
                    variant="secondary"
                  >
                    {isSavingEntry && !isCorrecting && <Loader2 className="h-4 w-4 animate-spin" />}
                    {isSavingEntry && !isCorrecting ? t('finishing') : t('finish')}
                  </Button>
                  <Button
                    onClick={handleSaveAndCorrect}
                    disabled={isSavingEntry || isCorrecting || !bodyText.trim()}
                  >
                    {isCorrecting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    {isCorrecting ? t('correcting') : t('finishAndCorrect')}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {showUncorrected && currentFace === 'writing' && selected && (
            <div className="flex h-full min-h-[24rem] flex-col">
              <div className="flex-1 px-5 py-1 font-reading text-base leading-8 whitespace-pre-wrap">
                {selected.body}
              </div>
              <div className="journal-actions sticky bottom-16 z-10 -ml-12 flex items-center justify-between gap-3 border-t border-[var(--lip)] bg-card py-3 pr-5 pl-[4.25rem] sm:-ml-16 sm:pl-[5.25rem] md:bottom-0">
                <span className="text-xs text-muted-foreground">{t('finishedHint')}</span>
                <Button onClick={handleCorrect} disabled={isCorrecting}>
                  {isCorrecting && <Loader2 className="h-4 w-4 animate-spin" />}
                  {isCorrecting ? t('correcting') : t('getCorrection')}
                </Button>
              </div>
            </div>
          )}

          {!showEditor && !showUncorrected && selected && currentFace === 'writing' && (
            <div className="px-5 py-1 font-reading text-base leading-8 whitespace-pre-wrap">
              {selected.status === 'draft' && selected.corrections !== null && (
                <p className="mb-2 font-sans text-xs text-muted-foreground">
                  {t('correctedDraftNote')}
                </p>
              )}
              {selected.body}
            </div>
          )}

          {selected && currentFace === 'corrections' && <CorrectionView entry={selected} />}
          {selected && currentFace === 'critique' && <CritiquePanel critique={selected.critique} />}
          {selected && currentFace === 'revision' && (
            <RevisionPanel
              entry={selected}
              value={revisionText}
              onChange={setRevisionText}
              onSave={handleSaveRevision}
              isSaving={isSavingRevision}
              saveStatus={revisionStatus}
            />
          )}
        </NotebookPage>
      </div>
    </main>
  );
}
