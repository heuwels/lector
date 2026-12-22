'use client';

// Listen-along player for audio-backed lessons (#185): the lesson's audio +
// its timestamped transcript segments, with the reader's word-state coloring
// (shared <WordCell>). Two sub-modes over one transport:
//
// - Continuous (default): flowing playback with scrub/seek; the spoken
//   sentence highlights as the audio plays.
// - Shadow: the stepped drill of #39 over the real recording — one sentence
//   plays and auto-pauses so the learner repeats it aloud (honour system),
//   with Repeat / Prev / Next / speed. #39's Split step needs word-level
//   timepoints and ships later.
//
// Tapping any word auto-pauses and opens the translation drawer via the same
// onWordClick contract MarkdownReader uses, so vocab actions work identically.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpenText,
  FastForward,
  Pause,
  Play,
  Repeat2,
  Rewind,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import type { AudioTranscriptSegment, Lesson, WordState } from '@/types';
import {
  foldWord,
  getLanguageConfig,
  isValidLanguageCode,
  makeWordSegmentation,
  parseStoredSegmentWords,
} from '@/lib/languages';
import { useActiveLanguage } from '@/utils/hooks';
import { splitWords, wordAnchor } from '@/components/MarkdownReader/utils';
import type { WordAnchor } from '@/components/MarkdownReader/types';
import WordCell from '@/components/WordCell';
import MarkRemainingKnown from '@/components/MarkRemainingKnown';
import {
  markRemainingBlockedReason,
  plainWordTokens,
  remainingNewWords,
  type WordStateLookup,
} from '@/components/MarkdownReader/remaining-words';
import { createAudioUnitPlayer, type UnitPlayer } from './drill-player';
import { activeSegmentIndex, formatClock, nextPlaybackRate } from './utils';
import { useTranslations } from '@/i18n';

const SKIP_SECONDS = 5;

// The same lookup that colours a word cell below.
const lookupFoldedKey: WordStateLookup = (map, word, pack) => map.get(foldWord(word, pack));

export interface ListenAlongProps {
  lesson: Lesson;
  segments: AudioTranscriptSegment[];
  audioUrl: string;
  knownWordsMap: Map<string, WordState>;
  wordPanelOpen?: boolean;
  onWordClick: (word: string, sentence: string, anchor?: WordAnchor) => void;
  /** Back to reading mode. */
  onExit: () => void;
  /** Receives the folded keys of the words that still render as new. */
  onMarkRemainingKnown?: (words: string[]) => Promise<void>;
}

const PLAYER_MODES = ['continuous', 'shadow'] as const;
type PlayerMode = (typeof PLAYER_MODES)[number];

interface ActiveListenWord {
  segmentIdx: number;
  wordIndex: number;
}

export default function ListenAlong({
  lesson,
  segments,
  audioUrl,
  knownWordsMap,
  wordPanelOpen = false,
  onWordClick,
  onExit,
  onMarkRemainingKnown,
}: ListenAlongProps) {
  const t = useTranslations('reader.listen');
  const activeLang = useActiveLanguage();
  // Tokenize by the LESSON's language, same rule as MarkdownReader.
  const pack =
    lesson.language && isValidLanguageCode(lesson.language)
      ? getLanguageConfig(lesson.language)
      : activeLang;

  const segmentation = useMemo(
    () => makeWordSegmentation(parseStoredSegmentWords(lesson.segmentWords)),
    [lesson.segmentWords],
  );
  const wordTokens = useMemo(
    () =>
      plainWordTokens(
        segments.map((segment) => segment.text),
        pack,
        segmentation,
      ),
    [segments, pack, segmentation],
  );
  const remainingWords = useMemo(
    () => remainingNewWords(wordTokens, pack, knownWordsMap, lookupFoldedKey),
    [wordTokens, pack, knownWordsMap],
  );

  const audioRef = useRef<HTMLAudioElement>(null);
  const unitPlayerRef = useRef<UnitPlayer | null>(null);
  const segmentRefs = useRef<Map<number, HTMLElement>>(new Map());
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const [mode, setMode] = useState<PlayerMode>('continuous');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentMs, setCurrentMs] = useState(0);
  const [rate, setRate] = useState(1);
  const [activeWord, setActiveWord] = useState<ActiveListenWord | null>(null);
  // Shadow's own pointer: which sentence the drill is on. Continuous derives
  // the highlight from the playhead instead.
  const [shadowIdx, setShadowIdx] = useState(0);

  const durationMs =
    lesson.audioDurationMs ?? (segments.length ? segments[segments.length - 1].endMs : 0);
  const playheadIdx = useMemo(() => activeSegmentIndex(segments, currentMs), [segments, currentMs]);
  const activeIdx = mode === 'shadow' ? shadowIdx : playheadIdx;

  const unitPlayer = useCallback((): UnitPlayer | null => {
    if (!audioRef.current) return null;
    if (!unitPlayerRef.current) unitPlayerRef.current = createAudioUnitPlayer(audioRef.current);
    return unitPlayerRef.current;
  }, []);

  useEffect(() => () => unitPlayerRef.current?.dispose(), []);

  // Slowing down must time-stretch, not drop pitch.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.preservesPitch = true;
    audio.playbackRate = rate;
  }, [rate]);

  // Word ring highlight follows the drawer: cleared whenever it's closed,
  // like the reader. Derived, not an effect — no cascading render.
  const effectiveActiveWord = wordPanelOpen ? activeWord : null;

  // Keep the active sentence in view while playing — but never while the
  // learner is mid-lookup (#433): tapping a word pauses playback, and that
  // isPlaying flip must not drag the view back under the drawer. Shadow has
  // the same wrinkle without the drawer: it pauses at every unit boundary,
  // and a bare playing→paused flip (word tap, unit end) re-centered too, so
  // shadow only scrolls when the drill actually moves or playback starts.
  const lastCenteredIdx = useRef(-1);
  useEffect(() => {
    const prevIdx = lastCenteredIdx.current;
    lastCenteredIdx.current = activeIdx;
    if (wordPanelOpen || activeIdx < 0) return;
    if (!isPlaying && (mode === 'continuous' || prevIdx === activeIdx)) return;
    segmentRefs.current.get(activeIdx)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [activeIdx, isPlaying, mode, wordPanelOpen]);

  const playSegment = useCallback(
    (idx: number) => {
      const segment = segments[idx];
      if (!segment) return;
      unitPlayer()?.playUnit(segment.startMs, segment.endMs);
    },
    [segments, unitPlayer],
  );

  const handlePlayPause = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying) {
      // Pausing manually also cancels a shadow unit's boundary poll.
      unitPlayer()?.stop();
      return;
    }
    if (mode === 'shadow') {
      playSegment(shadowIdx);
      return;
    }
    void audio.play().catch(() => {});
  }, [isPlaying, mode, playSegment, shadowIdx, unitPlayer]);

  const stepSentence = useCallback(
    (direction: -1 | 1) => {
      if (mode === 'shadow') {
        const next = Math.min(segments.length - 1, Math.max(0, shadowIdx + direction));
        setShadowIdx(next);
        playSegment(next);
        return;
      }
      const audio = audioRef.current;
      if (!audio) return;
      const target = Math.min(segments.length - 1, Math.max(0, playheadIdx + direction));
      const segment = segments[target];
      if (segment) audio.currentTime = segment.startMs / 1000;
    },
    [mode, playheadIdx, playSegment, segments, shadowIdx],
  );

  const skipSeconds = useCallback((delta: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = Math.max(0, audio.currentTime + delta);
  }, []);

  const handleModeChange = useCallback(
    (next: PlayerMode) => {
      if (next === mode) return;
      unitPlayer()?.stop();
      if (next === 'shadow') {
        // Start the drill at the sentence the listener is on.
        setShadowIdx(Math.max(0, playheadIdx));
      }
      setMode(next);
    },
    [mode, playheadIdx, unitPlayer],
  );

  const handleWordTap = useCallback(
    (segment: AudioTranscriptSegment, wordIndex: number, text: string, element: HTMLElement) => {
      // Interacting with a word always pauses — the whole point is to stop and
      // look it up without losing the playhead.
      unitPlayer()?.stop();
      // A keep-in-view glide launched at a segment boundary can still be
      // animating; a same-position programmatic scroll aborts it (#433), so
      // the view freezes where the learner tapped instead of sailing on.
      const scroller = scrollContainerRef.current;
      if (scroller) scroller.scrollTo({ top: scroller.scrollTop, behavior: 'auto' });
      setActiveWord({ segmentIdx: segment.idx, wordIndex });
      onWordClick(text, segment.text, wordAnchor(element));
    },
    [onWordClick, unitPlayer],
  );

  const handleSeek = (valueMs: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = valueMs / 1000;
    setCurrentMs(valueMs);
  };

  const transportButton =
    'flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40';

  return (
    <div className="flex h-full flex-col bg-card" data-testid="listen-along">
      {/* Header */}
      <header className="flex items-center justify-between border-b border-border px-4 py-2">
        <button
          onClick={onExit}
          data-testid="listen-along-exit"
          className="flex items-center gap-2 rounded-lg px-3 py-2 text-muted-foreground transition-colors hover:bg-accent"
        >
          <ArrowLeft className="h-5 w-5" />
          <span className="hidden sm:inline">{t('back')}</span>
        </button>
        <h1 className="mx-2 flex-1 truncate text-center text-sm font-medium text-foreground sm:text-lg">
          {lesson.title}
        </h1>
        {onMarkRemainingKnown && (
          <MarkRemainingKnown
            words={remainingWords}
            onConfirm={onMarkRemainingKnown}
            blockedReason={markRemainingBlockedReason(pack, activeLang.code)}
          />
        )}
        <button
          onClick={onExit}
          title={t('readAsText')}
          aria-label={t('readAsText')}
          className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-accent"
        >
          <BookOpenText className="h-5 w-5" />
        </button>
      </header>

      {/* Segments */}
      <div ref={scrollContainerRef} data-reader-content="" className="flex-1 overflow-auto">
        <div
          className="mx-auto max-w-[38em] px-4 py-8 sm:px-8"
          style={{ fontFamily: 'var(--font-literata), Georgia, serif' }}
        >
          {segments.map((segment, idx) => {
            const isActive = idx === activeIdx;
            return (
              <p
                key={segment.idx}
                ref={(el) => {
                  if (el) segmentRefs.current.set(idx, el);
                  else segmentRefs.current.delete(idx);
                }}
                data-testid="listen-segment"
                data-active-segment={isActive || undefined}
                onClick={(event) => {
                  // Row tap (not on a word) jumps playback to this sentence.
                  if ((event.target as HTMLElement).closest('[data-testid="reader-word"]')) return;
                  if (mode === 'shadow') {
                    setShadowIdx(idx);
                    playSegment(idx);
                  } else {
                    handleSeek(segment.startMs);
                  }
                }}
                className={`my-1 cursor-pointer rounded-xl px-3 py-2 text-lg leading-[1.9] transition-colors sm:text-xl ${
                  isActive
                    ? 'bg-[color-mix(in_srgb,var(--clay)_12%,transparent)]'
                    : 'hover:bg-accent/50'
                }`}
              >
                {splitWords(segment.text, pack, segmentation).map((part, partIndex) =>
                  part.isWord ? (
                    <WordCell
                      key={partIndex}
                      text={part.text}
                      state={knownWordsMap.get(foldWord(part.text, pack))}
                      isActive={
                        effectiveActiveWord?.segmentIdx === segment.idx &&
                        effectiveActiveWord.wordIndex === partIndex
                      }
                      onActivate={(text, element) =>
                        handleWordTap(segment, partIndex, text, element)
                      }
                    />
                  ) : (
                    <span key={partIndex}>{part.text}</span>
                  ),
                )}
              </p>
            );
          })}
        </div>
      </div>

      {/* Transport */}
      <div className="border-t border-border bg-card px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-[38em]">
          {/* Mode toggle + progress */}
          <div className="flex items-center justify-between gap-2 py-1">
            <div className="flex rounded-lg border border-border p-0.5 text-xs">
              {PLAYER_MODES.map((m) => (
                <button
                  key={m}
                  onClick={() => handleModeChange(m)}
                  data-testid={`listen-mode-${m}`}
                  className={`rounded-md px-3 py-1.5 font-medium capitalize transition-colors ${
                    mode === m
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {t(`mode.${m}`)}
                </button>
              ))}
            </div>
            <div className="text-xs text-muted-foreground" data-testid="listen-progress">
              {mode === 'shadow'
                ? t('sentenceProgress', {
                    current: Math.min(shadowIdx + 1, segments.length),
                    total: segments.length,
                  })
                : `${formatClock(currentMs)} / ${formatClock(durationMs)}`}
            </div>
          </div>

          {/* Scrubber (continuous only) */}
          {mode === 'continuous' && (
            <input
              type="range"
              min={0}
              max={Math.max(durationMs, 1)}
              value={Math.min(currentMs, durationMs)}
              onChange={(event) => handleSeek(Number(event.target.value))}
              aria-label={t('seek')}
              data-testid="listen-scrubber"
              className="w-full accent-[var(--clay)]"
            />
          )}

          {/* Controls */}
          <div className="flex items-center justify-center gap-1 sm:gap-2">
            <button
              onClick={() => setRate(nextPlaybackRate(rate))}
              title={t('speed')}
              data-testid="listen-speed"
              className="flex h-11 min-w-11 items-center justify-center rounded-lg px-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              {rate}×
            </button>
            <button
              onClick={() => stepSentence(-1)}
              title={t('previousSentence')}
              aria-label={t('previousSentence')}
              data-testid="listen-prev-sentence"
              className={transportButton}
            >
              <SkipBack className="h-5 w-5" />
            </button>
            {mode === 'continuous' && (
              <button
                onClick={() => skipSeconds(-SKIP_SECONDS)}
                title={t('skipBack', { seconds: SKIP_SECONDS })}
                aria-label={t('skipBack', { seconds: SKIP_SECONDS })}
                className={transportButton}
              >
                <Rewind className="h-5 w-5" />
              </button>
            )}
            <button
              onClick={handlePlayPause}
              title={isPlaying ? t('pause') : t('play')}
              aria-label={isPlaying ? t('pause') : t('play')}
              data-testid="listen-play-pause"
              className="flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary/90"
            >
              {isPlaying ? <Pause className="h-6 w-6" /> : <Play className="ml-0.5 h-6 w-6" />}
            </button>
            {mode === 'continuous' ? (
              <button
                onClick={() => skipSeconds(SKIP_SECONDS)}
                title={t('skipForward', { seconds: SKIP_SECONDS })}
                aria-label={t('skipForward', { seconds: SKIP_SECONDS })}
                className={transportButton}
              >
                <FastForward className="h-5 w-5" />
              </button>
            ) : (
              <button
                onClick={() => playSegment(shadowIdx)}
                title={t('repeatSentence')}
                aria-label={t('repeatSentence')}
                data-testid="listen-repeat"
                className={transportButton}
              >
                <Repeat2 className="h-5 w-5" />
              </button>
            )}
            <button
              onClick={() => stepSentence(1)}
              title={t('nextSentence')}
              aria-label={t('nextSentence')}
              data-testid="listen-next-sentence"
              className={transportButton}
            >
              <SkipForward className="h-5 w-5" />
            </button>
          </div>
        </div>
      </div>

      <audio
        ref={audioRef}
        src={audioUrl}
        preload="metadata"
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onTimeUpdate={(event) => setCurrentMs(Math.round(event.currentTarget.currentTime * 1000))}
        data-testid="listen-audio"
      />
    </div>
  );
}
