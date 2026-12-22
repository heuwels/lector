'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  CircleCheck,
  ChevronLeft,
  ChevronRight,
  Languages,
  LoaderCircle,
  SquarePen,
} from 'lucide-react';
import { toast } from 'sonner';
import { getLessonReadings, updateLessonProgress } from '@/lib/data-layer';
import { createTrailingThrottle } from './throttle';
import { snapToWordBoundaries } from './utils';
import {
  foldWord,
  getLanguageConfig,
  isValidLanguageCode,
  makeWordSegmentation,
  splitSentences,
  tokenize,
} from '@/lib/languages';
import { parseSegmentWords, readableRangeText, readableText, wordAnchor } from './utils';
import { usePhraseTouchSelection } from './usePhraseTouchSelection';
import { useActiveLanguage, useProseStyleSettings } from '@/utils/hooks';
import { resolveProseStyle } from '@/lib/prose-style';
import { MarkdownReaderProps } from './types';
import { Button } from '@/components/ui/button';
import ReaderArticle, { type ActiveReaderWord, type ReaderSection } from './ReaderArticle';
import { readPosition, scrollToPosition } from './read-position';
import { displayedText } from '@/lib/simplified-lesson';
import { ANNOTATION_MODES, type AnnotationMode } from './annotation';
import { SETTINGS_KEYS } from '@/app/settings/constants';
import TranscriptReader from './TranscriptReader';
import MarkRemainingKnown from '@/components/MarkRemainingKnown';
import {
  markRemainingBlockedReason,
  markdownWordTokens,
  plainWordTokens,
  remainingNewWords,
} from './remaining-words';
import YouTubePlayer, { type SeekTarget } from '@/components/YouTubePlayer';
import type { TranscriptSegment, YouTubeSourceMeta } from '@/types';
import { useTranslations } from '@/i18n';

export default function MarkdownReader({
  lesson,
  onWordClick,
  wordPanelOpen = false,
  simplified = null,
  hasSimplified = false,
  onReadPosition,
  toolbar,
  onClose,
  onSaveText,
  onEditingChange,
  knownWordsMap,
  prevLesson,
  nextLesson,
  headerAction,
  onMarkRemainingKnown,
  onCompleteLesson,
}: MarkdownReaderProps) {
  const t = useTranslations('reader.markdown');
  const tSimplify = useTranslations('reader.simplify');
  const tComplete = useTranslations('reader.completeLesson');
  const router = useRouter();
  const activeLang = useActiveLanguage();
  // Tokenize by the LESSON's language, not the active UI language: content
  // keeps its own script rules (e.g. the Afrikaans 'n article) even when it
  // renders while another language is active — reachable when the client and
  // server language settings disagree. Pre-#289 the word pattern was global,
  // which masked the difference.
  const pack =
    lesson.language && isValidLanguageCode(lesson.language)
      ? getLanguageConfig(lesson.language)
      : activeLang;
  // The lesson's stored segmentation (#289 4.2). Built once per lesson, not per
  // block: every block matches against the same vocabulary. Null for spaced
  // languages and for CJK imported before 4.2, and the tokenizer then falls
  // back to Intl.Segmenter, so an absent value is never an error.
  const segmentWords = simplified ? simplified.segmentWords : lesson.segmentWords;
  const segmentation = useMemo(
    () => makeWordSegmentation(parseSegmentWords(segmentWords)),
    [segmentWords],
  );
  // Whether this language has pronunciations worth printing above the words
  // (#289 4.4). Opt-in per pack: a pack whose dictionary has sparse readings
  // would show ruby over a few words and nothing over the rest, which reads as
  // a bug rather than a feature.
  const supportsAnnotation = Boolean(pack.pronunciation.annotation);
  // Reader typography (#570). Resolved against the LESSON's pack for the same
  // reason the tokenizer is: a Japanese lesson keeps the leading Japanese needs
  // even when another language is the active one.
  const proseSettings = useProseStyleSettings();
  const prose = useMemo(() => resolveProseStyle(pack, proseSettings), [pack, proseSettings]);
  const [annotationMode, setAnnotationMode] = useState<AnnotationMode>('learning');
  const [readings, setReadings] = useState<Map<string, string> | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [highlightedPhrase, setHighlightedPhrase] = useState<string[]>([]);
  // The single word the user last clicked (drawer target). Identified by its
  // block's source offset + word index within the block so we highlight the
  // exact instance clicked, not every occurrence of that spelling. Cleared
  // when a phrase is selected instead.
  const [activeWord, setActiveWord] = useState<ActiveReaderWord | null>(null);
  const [scrollPercentage, setScrollPercentage] = useState(0);
  const [isEditing, setIsEditing] = useState(false);
  const [draftContent, setDraftContent] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // YouTube transcript lessons (#334): parse the stored segments + provenance.
  // A malformed/empty payload falls back to the ordinary markdown reader.
  const transcript = useMemo(() => {
    if (lesson.sourceType !== 'youtube') return null;
    try {
      const segments = lesson.segments ? (JSON.parse(lesson.segments) as TranscriptSegment[]) : [];
      const meta = lesson.sourceMeta ? (JSON.parse(lesson.sourceMeta) as YouTubeSourceMeta) : null;
      if (!Array.isArray(segments) || segments.length === 0 || !meta?.videoId) return null;
      return { segments, meta };
    } catch {
      return null;
    }
  }, [lesson.sourceType, lesson.segments, lesson.sourceMeta]);

  const paragraphs = simplified?.paragraphs ?? null;
  const [originals, setOriginals] = useState<ReadonlySet<number>>(new Set());
  useEffect(() => setOriginals(new Set()), [paragraphs]);
  const sections = useMemo(
    () =>
      paragraphs?.map((paragraph, index): ReaderSection => {
        if (paragraph.text === paragraph.original) return { text: paragraph.text, version: null };
        return originals.has(index)
          ? { text: paragraph.original, version: 'original' }
          : { text: paragraph.text, version: 'simplified' };
      }),
    [paragraphs, originals],
  );
  const toggleSection = useCallback((index: number) => {
    setActiveWord(null);
    setHighlightedPhrase([]);
    setOriginals((current) => {
      const next = new Set(current);
      if (!next.delete(index)) next.add(index);
      return next;
    });
  }, []);
  const content = paragraphs ? displayedText(paragraphs, originals) : lesson.textContent;

  const wordTokens = useMemo(
    () =>
      transcript && !paragraphs
        ? plainWordTokens(
            transcript.segments.map((segment) => segment.text),
            pack,
            segmentation,
          )
        : markdownWordTokens(content, pack, segmentation),
    [transcript, paragraphs, content, pack, segmentation],
  );
  const remainingWords = useMemo(
    () => remainingNewWords(wordTokens, pack, knownWordsMap),
    [wordTokens, pack, knownWordsMap],
  );
  const markRemainingBlocked = markRemainingBlockedReason(pack, activeLang.code);
  const wordsToMark = onMarkRemainingKnown && !markRemainingBlocked ? remainingWords : [];

  const [completing, setCompleting] = useState(false);
  const completeLesson = async () => {
    if (!onCompleteLesson) return;
    setCompleting(true);
    try {
      if (wordsToMark.length > 0) await onMarkRemainingKnown?.(wordsToMark);
      await onCompleteLesson();
    } catch {
      toast.error(tComplete('failed'));
      setCompleting(false);
      return;
    }
    if (nextLesson) router.push(`/read/${nextLesson.id}`);
    else router.push(lesson.collectionId ? `/collection/${lesson.collectionId}` : '/');
  };

  const [seekTarget, setSeekTarget] = useState<SeekTarget | null>(null);
  const [activeSegmentIndex, setActiveSegmentIndex] = useState<number | null>(null);
  const seekNonce = useRef(0);
  const handleSeek = useCallback((seconds: number, segmentIndex: number) => {
    seekNonce.current += 1;
    setSeekTarget({ seconds, nonce: seekNonce.current });
    setActiveSegmentIndex(segmentIndex);
  }, []);

  // Editing rewrites the flattened text, which would desync the timestamped
  // segments — so transcript correction is disabled for MVP (#334 follow-up).
  const canEdit = !transcript && !simplified && !!onSaveText;

  const startEdit = useCallback(() => {
    setDraftContent(lesson.textContent);
    setSaveError(null);
    setIsEditing(true);
    onEditingChange?.(true);
  }, [lesson.textContent, onEditingChange]);

  const cancelEdit = useCallback(() => {
    setIsEditing(false);
    setDraftContent('');
    setSaveError(null);
    onEditingChange?.(false);
  }, [onEditingChange]);

  const saveEdit = useCallback(async () => {
    if (!onSaveText) return;
    setIsSaving(true);
    setSaveError(null);
    try {
      await onSaveText(draftContent);
      setIsEditing(false);
      setDraftContent('');
      onEditingChange?.(false);
    } catch (err) {
      console.error('Failed to save lesson text:', err);
      setSaveError(err instanceof Error ? err.message : t('saveFailed'));
    } finally {
      setIsSaving(false);
    }
  }, [draftContent, onSaveText, onEditingChange, t]);

  // Restore the annotation preference after mount, never during render: the
  // server has no localStorage, so reading it in the initial state would give
  // the server and the client different markup and React would discard the
  // whole tree.
  useEffect(() => {
    const saved = localStorage.getItem(SETTINGS_KEYS.ANNOTATION_MODE);
    if (saved && (ANNOTATION_MODES as readonly string[]).includes(saved)) {
      setAnnotationMode(saved as AnnotationMode);
    }
  }, []);

  const cycleAnnotationMode = useCallback(() => {
    setAnnotationMode((current) => {
      const next =
        ANNOTATION_MODES[(ANNOTATION_MODES.indexOf(current) + 1) % ANNOTATION_MODES.length];
      localStorage.setItem(SETTINGS_KEYS.ANNOTATION_MODE, next);
      return next;
    });
  }, []);

  // Fetch the readings whenever the pack supports them, even while the mode is
  // 'off', so the toggle prints ruby at once instead of after a round trip.
  // Deliberately not gated on annotationMode: that would refetch on every
  // toggle and hand the blocks a new Map identity, which re-renders every one
  // of them.
  useEffect(() => {
    if (!supportsAnnotation) {
      setReadings(null);
      return;
    }
    let live = true;
    // Fails soft. No readings means no ruby, which is the pre-#289 reader — a
    // dictionary outage must not blank the text.
    const load = () => {
      getLessonReadings(lesson.id, pack.code)
        .then((map) => {
          if (live) setReadings(map);
        })
        .catch(() => {
          if (live) setReadings(null);
        });
    };
    load();

    // Ask again when the tab comes back. Nothing else in this effect can
    // re-run while the reader sits open, so a reader that loaded before a
    // language's dictionary shipped, or before a deploy changed where the
    // readings come from, kept an empty map until it remounted. That looked
    // exactly like the feature being broken, and a hard refresh was the only
    // cure.
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      live = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
    // textContent is a dependency because an edit can introduce words the
    // cached set has no reading for. updateLesson drops the cache entry, so
    // this re-run fetches rather than reads the stale one.
  }, [lesson.id, lesson.textContent, paragraphs, pack.code, supportsAnnotation]);

  // Restore the last reading position from the lesson itself —
  // progress_scrollPosition is exactly what the scroll handler below saves.
  // (The old code read a `reading-position-*` settings key that nothing ever
  // wrote, so every partially-read lesson reopened at the top, #234.) The ref
  // guards re-runs so a prop refresh mid-read can't yank the viewport back.
  const position = useRef(0);
  const shownParagraphs = useRef(paragraphs);
  useLayoutEffect(() => {
    if (shownParagraphs.current === paragraphs) return;
    shownParagraphs.current = paragraphs;
    if (containerRef.current) scrollToPosition(containerRef.current, paragraphs, position.current);
  }, [paragraphs]);

  const restoredForLesson = useRef<string | null>(null);
  useEffect(() => {
    if (restoredForLesson.current === lesson.id) return;
    restoredForLesson.current = lesson.id;
    if (containerRef.current && lesson.progress_scrollPosition > 0) {
      containerRef.current.scrollTop = lesson.progress_scrollPosition;
    }
  }, [lesson.id, lesson.progress_scrollPosition]);

  // Persist scroll progress at most once per second (trailing edge, latest
  // position wins) instead of one PUT per scroll event (#234); pending state
  // is flushed on unmount/lesson change so the final position isn't lost.
  const progressWriter = useMemo(
    () =>
      createTrailingThrottle((scrollTop: number, percentage: number) => {
        updateLessonProgress(lesson.id, { scrollPosition: scrollTop, percentComplete: percentage });
      }, 1000),
    [lesson.id],
  );
  useEffect(() => () => progressWriter.flush(), [progressWriter]);

  // Save scroll position on scroll
  const handleScroll = useCallback(() => {
    if (!containerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = containerRef.current;
    const percentage = Math.round((scrollTop / (scrollHeight - clientHeight)) * 100) || 0;
    position.current = readPosition(containerRef.current, paragraphs);
    onReadPosition?.(position.current);
    setScrollPercentage(percentage);
    progressWriter(scrollTop, percentage);
  }, [progressWriter, paragraphs, onReadPosition]);

  const findSentence = useCallback(
    (element: HTMLElement): string => {
      const block = element.closest('p, li, blockquote, h1, h2, h3, h4, h5, h6');
      // readableText, not textContent — see the note on the ReaderArticle copy.
      // A ruby annotation would interleave and corrupt vocab.sentence (#289 4.4).
      const text = block ? readableText(block) : '';
      const wordText = readableText(element);

      const sentences = splitSentences(text, pack);
      for (const sentence of sentences) {
        if (sentence.includes(wordText)) {
          return sentence.trim();
        }
      }
      return text.trim();
    },
    [pack],
  );

  // The words of a selected phrase, folded, in document order.
  //
  // Splits with the pack's tokenizer rather than on whitespace. Chinese writes
  // no spaces, so a whitespace split returned the whole phrase as one token,
  // computePhraseHighlightSet compared that token against single words, and no
  // phrase ever highlighted in an unspaced script (#213).
  const phraseWords = useCallback(
    (text: string): string[] =>
      tokenize(text, pack, segmentation)
        .filter((token) => token.isWord)
        .map((token) => foldWord(token.text, pack)),
    [pack, segmentation],
  );

  const clearPhraseHighlight = useCallback(() => {
    setHighlightedPhrase([]);
  }, []);

  // Drop the word/phrase highlight when the drawer closes (Esc, the X, or a
  // click away), so a dismissed lookup doesn't leave the reader marked up.
  // Only acts on close — opening/re-targeting keeps whatever was just set.
  // Clear before paint: a passive cleanup can replace a word node after a
  // keyboard user has already focused it, sending their next keypress to body.
  useLayoutEffect(() => {
    if (!wordPanelOpen) {
      setActiveWord(null);
      setHighlightedPhrase([]);
    }
  }, [wordPanelOpen]);

  // Look up a selected phrase, whichever gesture selected it.
  //
  // A phrase means two or more words. Counted with the tokenizer, not by
  // looking for a space, so the check holds in an unspaced script (#213).
  const lookUpPhrase = useCallback(
    (text: string, wordElement: HTMLElement | null) => {
      const words = phraseWords(text);
      if (words.length < 2) return;

      // Clear browser selection but apply our own visual highlight. The
      // single-word active highlight gives way to the phrase highlight.
      window.getSelection()?.removeAllRanges();
      setActiveWord(null);
      setHighlightedPhrase(words);

      onWordClick(
        text,
        wordElement ? findSentence(wordElement) : '',
        wordElement ? wordAnchor(wordElement) : undefined,
      );
    },
    [onWordClick, phraseWords, findSentence],
  );

  // Handle text selection for phrases
  const handleMouseUp = useCallback(() => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) return;

    const rawText = selection.toString().trim();
    if (!rawText || phraseWords(rawText).length < 2) return;

    // Snap to word boundaries
    // Same segmentation the render used, or a phrase drag snaps to boundaries
    // the reader never drew (#289 4.2).
    const snappedText = snapToWordBoundaries(selection, pack, segmentation);
    if (!snappedText) return;

    lookUpPhrase(snappedText, selection.anchorNode?.parentElement as HTMLElement);
  }, [lookUpPhrase, phraseWords, pack, segmentation]);

  // The touch gesture reports its endpoint spans, so the phrase text comes from
  // the DOM between them. That keeps the spacing of the rendered text, which a
  // join of the word list would not in an unspaced script.
  const handleTouchPhrase = useCallback(
    (first: HTMLElement, last: HTMLElement) => {
      const range = document.createRange();
      range.setStartBefore(first);
      range.setEndAfter(last);
      lookUpPhrase(readableRangeText(range).trim(), first);
    },
    [lookUpPhrase],
  );

  usePhraseTouchSelection(containerRef, handleTouchPhrase);

  const article = (
    <ReaderArticle
      content={content}
      sections={sections}
      onToggleSection={toggleSection}
      pack={pack}
      prose={prose}
      segmentation={segmentation}
      knownWordsMap={knownWordsMap}
      readings={readings}
      annotationMode={annotationMode}
      highlightedPhrase={highlightedPhrase}
      activeWord={activeWord}
      onWordClick={onWordClick}
      onActivateWord={setActiveWord}
      onClearPhrase={clearPhraseHighlight}
    />
  );

  return (
    <div className="flex h-full flex-col bg-card print:block print:h-auto">
      {/* Header */}
      <header className="flex items-center justify-between border-b border-border px-4 py-2 print:border-0 print:px-0">
        <button
          onClick={onClose}
          disabled={isEditing}
          className="flex items-center gap-2 rounded-lg px-3 py-2 text-muted-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent print:hidden"
        >
          <ArrowLeft className="h-5 w-5" />
          <span className="hidden sm:inline">{t('back')}</span>
        </button>

        <h1 className="mx-2 flex-1 truncate text-center text-sm font-medium text-foreground sm:text-lg print:mx-0 print:text-left print:text-2xl print:font-bold">
          {lesson.title}
        </h1>

        {isEditing ? (
          <div className="flex items-center gap-2 print:hidden">
            <Button
              variant="ghost"
              size="sm"
              onClick={cancelEdit}
              disabled={isSaving}
              data-testid="edit-text-cancel"
            >
              {t('cancel')}
            </Button>
            <Button size="sm" onClick={saveEdit} disabled={isSaving} data-testid="edit-text-save">
              {isSaving ? t('saving') : t('save')}
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2 print:hidden">
            <div className="text-sm text-muted-foreground">{scrollPercentage}%</div>
            {supportsAnnotation && (
              <button
                onClick={cycleAnnotationMode}
                data-testid="annotation-mode-button"
                title={t('pronunciation', { mode: t(`annotationMode.${annotationMode}`) })}
                aria-label={t('pronunciation', { mode: t(`annotationMode.${annotationMode}`) })}
                className={`flex items-center gap-1.5 rounded-lg p-2 transition-colors hover:bg-accent ${
                  annotationMode === 'off' ? 'text-muted-foreground/50' : 'text-muted-foreground'
                }`}
              >
                <Languages className="h-5 w-5" />
                <span className="hidden text-xs sm:inline">
                  {t(`annotationMode.${annotationMode}`)}
                </span>
              </button>
            )}
            {onMarkRemainingKnown && (
              <MarkRemainingKnown
                words={remainingWords}
                onConfirm={onMarkRemainingKnown}
                blockedReason={markRemainingBlocked}
              />
            )}
            {headerAction}
            {canEdit && (
              <button
                onClick={startEdit}
                data-testid="edit-text-button"
                title={t('editText')}
                aria-label={t('editText')}
                className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-accent"
              >
                <SquarePen className="h-5 w-5" />
              </button>
            )}
          </div>
        )}
      </header>
      {!isEditing && toolbar}

      {/* Content */}
      <div
        ref={containerRef}
        data-reader-content=""
        data-testid="reader-scroll"
        onScroll={handleScroll}
        onMouseUp={handleMouseUp}
        className="flex-1 overflow-auto print:block print:h-auto print:overflow-visible"
      >
        {isEditing ? (
          <div className="mx-auto max-w-[38em] px-4 py-8 sm:px-8 sm:py-12">
            <textarea
              data-testid="edit-text-textarea"
              value={draftContent}
              onChange={(e) => setDraftContent(e.target.value)}
              disabled={isSaving}
              autoFocus
              spellCheck={false}
              className="min-h-[60vh] w-full resize-y rounded-lg border border-input bg-background p-4 font-mono text-base leading-relaxed text-foreground focus:border-ring focus:ring-1 focus:ring-ring focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
            />
            {saveError && (
              <p data-testid="edit-text-error" className="mt-2 text-sm text-destructive">
                {saveError}
              </p>
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              {t('editHint')} {hasSimplified && tSimplify('editHint')}
            </p>
          </div>
        ) : transcript ? (
          <>
            <div className="sticky top-0 z-10 mx-auto max-w-[46em] bg-card px-4 pt-4 pb-2 sm:px-8">
              <YouTubePlayer videoId={transcript.meta.videoId} seekTarget={seekTarget} />
              <a
                href={transcript.meta.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-2 block text-xs text-muted-foreground hover:text-foreground hover:underline"
              >
                {transcript.meta.channel
                  ? t('captionSourceWithChannel', {
                      kind: transcript.meta.captionKind,
                      channel: transcript.meta.channel,
                    })
                  : t('captionSource', { kind: transcript.meta.captionKind })}
              </a>
            </div>
            {sections ? null : (
              <TranscriptReader
                segments={transcript.segments}
                sourceUrl={transcript.meta.sourceUrl}
                pack={pack}
                prose={prose}
                segmentation={segmentation}
                knownWordsMap={knownWordsMap}
                readings={readings}
                annotationMode={annotationMode}
                highlightedPhrase={highlightedPhrase}
                activeWord={activeWord}
                activeSegmentIndex={activeSegmentIndex}
                onWordClick={onWordClick}
                onActivateWord={setActiveWord}
                onClearPhrase={clearPhraseHighlight}
                onSeek={handleSeek}
              />
            )}
            {sections && article}
          </>
        ) : (
          article
        )}

        {!isEditing && onCompleteLesson && (
          <div className="mx-auto flex max-w-[38em] flex-col items-center gap-2 px-4 pb-8 sm:px-8 print:hidden">
            <Button
              onClick={() => void completeLesson()}
              disabled={completing}
              aria-busy={completing || undefined}
              data-testid="complete-lesson"
            >
              {completing ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <CircleCheck className="h-4 w-4" />
              )}
              {completing ? tComplete('completing') : tComplete('action')}
            </Button>
            {wordsToMark.length > 0 && (
              <p className="text-xs text-muted-foreground" data-testid="complete-lesson-hint">
                {tComplete('hint', { count: wordsToMark.length })}
              </p>
            )}
          </div>
        )}

        {/* Prev/Next navigation at bottom */}
        {!isEditing && (prevLesson || nextLesson) && (
          <div className="mx-auto flex max-w-[38em] items-center justify-between gap-4 px-4 pb-16 sm:px-8 print:hidden">
            {prevLesson ? (
              <button
                onClick={() => router.push(`/read/${prevLesson.id}`)}
                className="flex items-center gap-2 rounded-lg px-4 py-3 text-sm text-muted-foreground transition-colors hover:bg-accent"
              >
                <ChevronLeft className="h-4 w-4" />
                <span className="max-w-[12em] truncate">{prevLesson.title}</span>
              </button>
            ) : (
              <div />
            )}
            {nextLesson ? (
              <button
                onClick={() => router.push(`/read/${nextLesson.id}`)}
                className="flex items-center gap-2 rounded-lg px-4 py-3 text-sm text-muted-foreground transition-colors hover:bg-accent"
              >
                <span className="max-w-[12em] truncate">{nextLesson.title}</span>
                <ChevronRight className="h-4 w-4" />
              </button>
            ) : (
              <div />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
