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
import TranscriptControls from './TranscriptControls';
import MarkRemainingKnown from '@/components/MarkRemainingKnown';
import {
  markRemainingBlockedReason,
  markdownWordTokens,
  plainWordTokens,
  remainingNewWords,
} from './remaining-words';
import YouTubePlayer, { type SeekTarget } from '@/components/YouTubePlayer';
import type { TranscriptSegment, YouTubeSourceMeta } from '@/types';
import { useTranscriptFollow } from './useTranscriptFollow';
import { useTranslations } from '@/i18n';
import { cn } from '@/lib/utils';

/** Stable identity for lessons with no transcript, so the follow hook's
 *  callbacks never churn on a markdown lesson. */
const NO_SEGMENTS: TranscriptSegment[] = [];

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
  // The media band, when pinned over the transcript on a narrow screen. Its
  // height is what the follow must keep the active cue clear of (#827). On a
  // wide screen the media is a side column (Tailwind `lg`), so nothing is inset.
  const mediaRef = useRef<HTMLElement>(null);
  const mediaTopInset = useCallback(() => {
    if (typeof window === 'undefined' || window.matchMedia('(min-width: 1024px)').matches) {
      return 0;
    }
    return mediaRef.current?.getBoundingClientRect().height ?? 0;
  }, []);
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
  const [videoVisible, setVideoVisible] = useState(true);
  const seekNonce = useRef(0);
  // Playback follow (#827). Called for every lesson; a markdown lesson never
  // mounts a player, so the callbacks stay dormant.
  const {
    playerRef: ytPlayerRef,
    prefs: followPrefs,
    setPref: setFollowPref,
    activeSegmentIndex,
    playing: ytPlaying,
    isFollowing,
    playerReady: ytReady,
    onTime: ytOnTime,
    onStateChange: ytOnStateChange,
    onPlayerReady: ytOnPlayerReady,
    onManualScroll: ytOnManualScroll,
    isAutoScrolling: ytIsAutoScrolling,
    anchorAt: ytAnchorAt,
    resumeFollow: ytResumeFollow,
    toggle: ytToggle,
    pauseForLookup: ytPauseForLookup,
    resumeAfterLookup: ytResumeAfterLookup,
  } = useTranscriptFollow({
    segments: transcript?.segments ?? NO_SEGMENTS,
    containerRef,
    getTopInset: mediaTopInset,
  });
  // A word click in the transcript stops the video, so the cue the learner is
  // reading holds still; playback resumes on that same sentence. A click the
  // page declines (an over-cap phrase) reports `false`, so the hold is released
  // at once rather than leaving the video paused with no lookup open.
  const handleWordClick = useCallback<MarkdownReaderProps['onWordClick']>(
    async (...args) => {
      ytPauseForLookup();
      const accepted = await onWordClick(...args);
      if (accepted === false) ytResumeAfterLookup();
    },
    [onWordClick, ytPauseForLookup, ytResumeAfterLookup],
  );

  const handleSeek = useCallback(
    (seconds: number, segmentIndex: number) => {
      seekNonce.current += 1;
      setSeekTarget({ seconds, nonce: seekNonce.current });
      ytAnchorAt(segmentIndex);
    },
    [ytAnchorAt],
  );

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
  // Playback seconds ride along in the same write, so a lesson with a player
  // records both how far it was read and where the video stopped.
  const playbackSeconds = useRef<number | null>(null);
  const playingRef = useRef(false);
  // Whether playback has run in this reader session. It lets a paused report
  // at 0 count as a seek back to the start rather than the mount snapshot.
  const playedRef = useRef(false);
  // The last position the scroll handler measured. The flush runs after React
  // has detached the container on unmount, so reading it then would save 0 and
  // send the next reader back to the top. Seeded from the stored values so a
  // write that lands before the first scroll event cannot regress either.
  const scrollSnapshot = useRef({ scrollTop: 0, percentComplete: 0 });
  const seededForLesson = useRef<string | null>(null);
  useEffect(() => {
    if (seededForLesson.current === lesson.id) return;
    seededForLesson.current = lesson.id;
    scrollSnapshot.current = {
      scrollTop: lesson.progress_scrollPosition ?? 0,
      percentComplete: lesson.progress_percentComplete ?? 0,
    };
  }, [lesson.id, lesson.progress_scrollPosition, lesson.progress_percentComplete]);

  const writeProgress = useCallback(
    (keepalive = false) => {
      const { scrollTop, percentComplete } = scrollSnapshot.current;
      const playback = playbackSeconds.current;
      updateLessonProgress(
        lesson.id,
        {
          scrollPosition: scrollTop,
          percentComplete,
          ...(playback === null ? {} : { playbackPosition: playback }),
        },
        // A write that carries a playback checkpoint must survive the tab
        // closing behind it: by the time `pagehide` runs, the trailing timer
        // has already fired and cleared the queue, so the flush cannot resend
        // it. A scroll-only write stays a normal request.
        { keepalive: keepalive || playback !== null },
      );
    },
    [lesson.id],
  );
  const progressWriter = useMemo(
    () => createTrailingThrottle(() => writeProgress(), 1000),
    [writeProgress],
  );

  // The throttle can hold a second of progress, so leaving has to flush it, and
  // the flush has to survive the navigation it is reacting to. `pagehide` covers
  // the hard navigation and the tab close, which tear the document down without
  // React unmounting; the cleanup covers the in-app routes. Both are needed,
  // because `pagehide` does not fire for a client-side route change.
  //
  // Only a queued write is flushed. An unconditional one would land after an
  // action like "complete lesson" and put this older reading position back.
  useEffect(() => {
    const flush = () => {
      if (!progressWriter.pending()) return;
      // Drop the queued call rather than invoking it, so the position is sent
      // once — with `keepalive`, which the queued form cannot use.
      progressWriter.cancel();
      writeProgress(true);
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [progressWriter, writeProgress]);

  const handlePlaybackTime = useCallback(
    (seconds: number) => {
      // Playback is progress on its own. A learner who watches without ever
      // scrolling still has a position to come back to. Only a video that has
      // actually run has one though: the player reports 0 on mount, before it
      // has restored the stored second, and saving that would erase the very
      // position the learner came back for.
      //
      // `playing` is the player's own state, not the pause that holds the
      // restored position: the player reports playing while it seeks there, so
      // a learner who opens the lesson and leaves without touching anything has
      // already established the stored position.
      //
      // A seek while paused delivers its new time with no playing report, so
      // the playing guard alone would leave the saved position behind. Every
      // paused report is a position the learner moved to except the startup
      // one: a fresh embed reports time 0 before anything has played (the
      // embed URL carries no start second), so a paused report at 0 from a
      // player that has never run is the mount snapshot, not a seek.
      if (playingRef.current || playedRef.current || seconds > 0) {
        playbackSeconds.current = seconds;
        progressWriter();
      }
      ytOnTime(seconds);
    },
    [ytOnTime, progressWriter],
  );

  // Pausing settles the position, and settling here rather than on the way out
  // is what makes it survive: the learner pauses, then leaves. Committing on
  // the way out cannot be relied on — a hard navigation or a tab close tears the
  // document down without React unmounting, and an in-flight request dies with
  // it. A paused report that carries no playback time writes no position, so a
  // resume mount cannot clear the stored one. The write goes out with
  // `keepalive`, so the navigation that follows the pause cannot cancel it.
  const handleStateChange = useCallback(
    (playing: boolean) => {
      playingRef.current = playing;
      if (playing) playedRef.current = true;
      if (!playing) {
        progressWriter.cancel();
        writeProgress(true);
      }
      ytOnStateChange(playing);
    },
    [ytOnStateChange, progressWriter, writeProgress],
  );

  // Save scroll position on scroll
  const handleScroll = useCallback(() => {
    if (!containerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = containerRef.current;
    const percentage = Math.round((scrollTop / (scrollHeight - clientHeight)) * 100) || 0;
    // Snapshot here, while the container is still mounted, so the trailing
    // flush can send the position even after the reader has unmounted.
    scrollSnapshot.current = { scrollTop, percentComplete: percentage };
    position.current = readPosition(containerRef.current, paragraphs);
    onReadPosition?.(position.current);
    setScrollPercentage(percentage);
    progressWriter();
    // The container also holds the video column on desktop; a scroll while our
    // own auto-scroll is moving is not the learner's.
    if (!ytIsAutoScrolling()) ytOnManualScroll();
  }, [progressWriter, paragraphs, onReadPosition, ytOnManualScroll, ytIsAutoScrolling]);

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
      // The lookup is over, so hand playback back if the lookup is what
      // stopped it. A pause the learner chose is left alone.
      ytResumeAfterLookup();
    }
  }, [wordPanelOpen, ytResumeAfterLookup]);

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

      ytPauseForLookup();
      onWordClick(
        text,
        wordElement ? findSentence(wordElement) : '',
        wordElement ? wordAnchor(wordElement) : undefined,
      );
    },
    [onWordClick, phraseWords, findSentence, ytPauseForLookup],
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
          data-testid="reader-back"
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
          // The video is pinned over the transcript: a full-width band at the
          // top on a narrow screen, a sticky column on the left on a wide one.
          // The transcript scrolls underneath it, and the follow centres the
          // active cue in the part of the pane the video does not cover (#827).
          <div className="flex flex-col lg:flex-row lg:items-start">
            <aside
              ref={mediaRef}
              data-testid="transcript-media"
              className="sticky top-0 z-10 border-b border-border bg-card px-4 pt-3 pb-2 sm:px-8 lg:top-1/2 lg:w-[38%] lg:max-w-[40rem] lg:min-w-[22rem] lg:shrink-0 lg:-translate-y-1/2 lg:self-start lg:border-r lg:border-b-0 xl:w-[36%] print:block"
            >
              <YouTubePlayer
                ref={ytPlayerRef}
                videoId={transcript.meta.videoId}
                startAt={lesson.progress_playbackPosition ?? 0}
                seekTarget={seekTarget}
                onTime={handlePlaybackTime}
                onStateChange={handleStateChange}
                onReady={ytOnPlayerReady}
                className={cn('w-full lg:max-w-none', !videoVisible && 'hidden')}
              />
              <TranscriptControls
                prefs={followPrefs}
                onPrefChange={setFollowPref}
                playing={ytPlaying}
                isFollowing={isFollowing}
                ready={ytReady}
                onToggle={ytToggle}
                onResync={ytResumeFollow}
                videoVisible={videoVisible}
                onToggleVideo={() => setVideoVisible((current) => !current)}
              />
            </aside>
            <div className="min-w-0 flex-1">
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
                  onWordClick={handleWordClick}
                  onActivateWord={setActiveWord}
                  onClearPhrase={clearPhraseHighlight}
                  onSeek={handleSeek}
                />
              )}
              {sections && article}
            </div>
          </div>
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
