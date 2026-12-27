'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import type { TranscriptSegment } from '@/types';
import type { YouTubePlayerHandle } from '@/components/YouTubePlayer';
import { cueAdvance, segmentIndexAt, type FollowPrefs } from '@/lib/transcript-follow';
import {
  readFollowPrefs,
  serverFollowPrefs,
  subscribeToFollowPrefs,
  writeFollowPref,
} from '@/utils/transcript-follow-storage';

interface UseTranscriptFollowArgs {
  segments: TranscriptSegment[];
  /** The scrolling element that holds the cues. */
  containerRef: RefObject<HTMLDivElement | null>;
  /**
   * Height in pixels of anything pinned over the top of the scroll container
   * (the video on a narrow screen). The visible area for text starts below it,
   * and the active cue is centred in that area, not the whole container.
   */
  getTopInset?: () => number;
}

/**
 * Keeps the highlighted cue on the playhead while the video runs (#827).
 *
 * The player reports its position; this hook turns that into an active cue,
 * scrolls it into view while the learner is following, and steps out of the way
 * the moment the learner scrolls by hand. In sentence mode the video stops every
 * few cues. The reader wires the returned callbacks to the player and the
 * scroll container, and reads the rest for rendering.
 */
export function useTranscriptFollow({
  segments,
  containerRef,
  getTopInset,
}: UseTranscriptFollowArgs) {
  const playerRef = useRef<YouTubePlayerHandle>(null);
  const prefs = useSyncExternalStore(subscribeToFollowPrefs, readFollowPrefs, serverFollowPrefs);
  const [activeSegmentIndex, setActiveSegmentIndex] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [isFollowing, setIsFollowing] = useState(true);
  const [playerReady, setPlayerReady] = useState(false);

  // Mirrors of the state the player callbacks read, so those callbacks never
  // change identity and the message listener is installed once.
  const activeRef = useRef<number | null>(null);
  // The cue sentence mode counts from. It must not follow the highlight: the
  // highlight moves with the playhead, so the count would never accumulate.
  const anchorRef = useRef<number | null>(null);
  const playingRef = useRef(false);
  const followingRef = useRef(true);
  // Set while a lookup holds the video paused, so closing the lookup can hand
  // playback back. Cleared by any play, including one the learner starts.
  const lookupPausedRef = useRef(false);
  const prefsRef = useRef(prefs);
  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);

  const setPref = useCallback(<K extends keyof FollowPrefs>(key: K, value: FollowPrefs[K]) => {
    writeFollowPref(key, value);
  }, []);

  const setActive = useCallback((index: number | null) => {
    activeRef.current = index;
    // A highlight with no anchor behind it (a cue click, a new lesson) starts
    // the sentence count here.
    if (index !== null && anchorRef.current === null) anchorRef.current = index;
    setActiveSegmentIndex(index);
  }, []);

  // While an auto-scroll we started is moving, the container's own `scroll`
  // events must not read as the learner scrolling by hand. The flag stays up
  // until the container stops moving (each scroll event re-arms a short timer),
  // so it covers the whole smooth-scroll motion however long it takes, and a
  // wheel or touchmove cancels it at once.
  const autoScrollActive = useRef(false);
  const autoScrollEndTimer = useRef<number | null>(null);
  // The delayed second pass of each alignment, so a manual scroll can cancel it.
  // Without this the correction lands 400 ms after the learner has taken over
  // and drags the view back to the playhead.
  const alignTimers = useRef<Set<number>>(new Set());
  // The deferred passes read the current alignment through a ref, so a timer
  // that outlives a render never calls a stale closure.
  const alignToVisibleRef = useRef<(index: number, behavior: ScrollBehavior) => void>(() => {});

  const beginAutoScroll = useCallback(() => {
    autoScrollActive.current = true;
    if (autoScrollEndTimer.current) window.clearTimeout(autoScrollEndTimer.current);
    // Safety net: if no scroll event ever arrives to end it, lift the flag.
    autoScrollEndTimer.current = window.setTimeout(() => {
      autoScrollActive.current = false;
    }, 1500);
  }, []);

  const scheduleAlignment = useCallback((index: number) => {
    const timer = window.setTimeout(() => {
      alignTimers.current.delete(timer);
      alignToVisibleRef.current(index, 'auto');
    }, 400);
    alignTimers.current.add(timer);
  }, []);

  const cancelAlignments = useCallback(() => {
    for (const timer of alignTimers.current) window.clearTimeout(timer);
    alignTimers.current.clear();
  }, []);

  /**
   * Bring the active cue to the middle of the visible text area. When the video
   * is pinned over the top of the container, the visible middle sits lower than
   * the container's own middle, so the cue is centred below the inset. Two
   * passes: the first starts the smooth scroll, the second re-measures once the
   * layout has settled and corrects any drift (a cue that changes height as ruby
   * or a drawer appears would otherwise land off-centre).
   */
  const alignToVisible = useCallback(
    (index: number, behavior: ScrollBehavior) => {
      const container = containerRef.current;
      const element = container?.querySelector<HTMLElement>(`[data-segment-index="${index}"]`);
      if (!container || !element) return;
      const inset = Math.max(0, getTopInset?.() ?? 0);
      const viewTop = container.getBoundingClientRect().top + inset;
      const viewHeight = Math.max(1, container.clientHeight - inset);
      const cueTop = element.getBoundingClientRect().top;
      // scrollIntoView centres in the container; the extra offset re-centres it
      // in the part of the container the video does not cover.
      const delta = cueTop - (viewTop + viewHeight / 2 - element.offsetHeight / 2);
      container.scrollBy({ top: delta, behavior });
    },
    [containerRef, getTopInset],
  );
  useEffect(() => {
    alignToVisibleRef.current = alignToVisible;
  }, [alignToVisible]);

  // Drop any pending correction when the reader unmounts.
  useEffect(() => cancelAlignments, [cancelAlignments]);

  const scrollToActive = useCallback(() => {
    const index = activeRef.current;
    if (index === null) return;
    beginAutoScroll();
    alignToVisible(index, 'smooth');
    scheduleAlignment(index);
  }, [alignToVisible, beginAutoScroll, scheduleAlignment]);

  const resumeFollow = useCallback(() => {
    followingRef.current = true;
    setIsFollowing(true);
    scrollToActive();
  }, [scrollToActive]);

  // A cue click seeks; it should also re-anchor the highlight and resume
  // following, since the learner asked for this sentence.
  const anchorAt = useCallback(
    (index: number) => {
      // A click asks for this sentence, so the sentence count restarts here
      // rather than from the cue that was active before the seek. Without this
      // a click to a later cue can satisfy the old stop count at once, and a
      // backward seek can play too many cues.
      anchorRef.current = index;
      setActive(index);
      resumeFollow();
    },
    [setActive, resumeFollow],
  );

  const onTime = useCallback(
    (seconds: number) => {
      const index = segmentIndexAt(segments, seconds);
      if (index < 0) {
        // Captions can start after zero. A playhead before the first cue is in
        // no cue, so clear the highlight instead of leaving a later one lit.
        // The sentence anchor goes with it: a count that survives here would
        // treat the next arrival at cue 0 as a continuation of the old run.
        anchorRef.current = null;
        if (activeRef.current !== null) setActive(null);
        return;
      }
      // A native backward seek while playing reports no state change, so the
      // anchor from before the seek survives. Move it back with the playhead,
      // or sentence mode would stop after the old count instead of the
      // learner's count from the new position. A forward seek is left alone:
      // the count from the old anchor is what the learner asked to keep.
      if (anchorRef.current !== null && index < anchorRef.current) anchorRef.current = index;
      if (prefsRef.current.mode === 'sentence' && playingRef.current) {
        const anchor = anchorRef.current;
        if (
          anchor !== null &&
          cueAdvance(segments, seconds, anchor) >= prefsRef.current.stopAfter
        ) {
          playerRef.current?.pause();
          anchorRef.current = index;
          setActive(index);
          return;
        }
      }
      if (index !== activeRef.current) setActive(index);
    },
    [segments, setActive],
  );

  const onStateChange = useCallback((next: boolean) => {
    const wasPlaying = playingRef.current;
    playingRef.current = next;
    setPlaying(next);
    // Only a paused→playing transition is a real resume: it ends the lookup hold
    // and restarts the sentence count. A repeated playing report is neither, and
    // one queued before the lookup pause landed would clear the hold.
    if (next && !wasPlaying) {
      lookupPausedRef.current = false;
      anchorRef.current = activeRef.current;
    }
  }, []);

  const onPlayerReady = useCallback(() => setPlayerReady(true), []);

  // The learner scrolled the transcript by hand: stop dragging the view back to
  // the playhead. The video keeps playing; the resync button brings the view back.
  const onManualScroll = useCallback(() => {
    // Drop a pending correction even while paused: sentence mode stops on a cue
    // and schedules one, and the timer would drag the view back over the
    // learner's own scroll.
    cancelAlignments();
    // Follow stays on while paused, so the mount restore scroll — not the
    // learner's — cannot raise the resync button on a reopened lesson.
    if (!playingRef.current) return;
    followingRef.current = false;
    setIsFollowing(false);
  }, [cancelAlignments]);

  // Watch the transcript container for user-driven scrolling. `wheel` and
  // `touchmove` are unambiguous intent and fire at once, cancelling any
  // in-flight auto-scroll; the `scroll` event also catches a scrollbar drag, and
  // re-arms the end timer so our own motion keeps the flag up until it stops.
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const onIntent = () => {
      autoScrollActive.current = false;
      if (autoScrollEndTimer.current) window.clearTimeout(autoScrollEndTimer.current);
      onManualScroll();
    };
    const onScroll = () => {
      if (!autoScrollActive.current) {
        onManualScroll();
        return;
      }
      if (autoScrollEndTimer.current) window.clearTimeout(autoScrollEndTimer.current);
      autoScrollEndTimer.current = window.setTimeout(() => {
        autoScrollActive.current = false;
      }, 120);
    };
    element.addEventListener('wheel', onIntent, { passive: true });
    element.addEventListener('touchmove', onIntent, { passive: true });
    element.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      element.removeEventListener('wheel', onIntent);
      element.removeEventListener('touchmove', onIntent);
      element.removeEventListener('scroll', onScroll);
    };
  }, [containerRef, onManualScroll]);

  /** True while an auto-scroll we started is still moving. */
  const isAutoScrolling = useCallback(() => autoScrollActive.current, []);

  const toggle = useCallback(() => {
    // Starting playback from the transport is the learner asking to follow, so
    // drop any earlier manual-scroll opt-out (the resync button stays for the
    // scroll that happens while it plays).
    if (!playingRef.current) resumeFollow();
    playerRef.current?.toggle();
  }, [resumeFollow]);

  /**
   * Looking a word up is the moment the learner needs the cue to hold still.
   * The video keeps its position, so playback resumes on the same sentence.
   * Only a video that was running is held: a learner who paused on purpose
   * stays paused.
   */
  const pauseForLookup = useCallback(() => {
    if (!prefsRef.current.pauseOnLookup) return;
    if (!playingRef.current) return;
    lookupPausedRef.current = true;
    playerRef.current?.pause();
  }, []);

  /**
   * The lookup is over. Start the video again only when the lookup is what
   * stopped it — a pause the learner chose is left alone.
   */
  const resumeAfterLookup = useCallback(() => {
    if (!lookupPausedRef.current) return;
    lookupPausedRef.current = false;
    resumeFollow();
    playerRef.current?.play();
  }, [resumeFollow]);

  // Auto-scroll the active cue into view while following. Two passes, like
  // `scrollToActive`: the second corrects the position once layout has settled.
  // Cancelling first covers the runs that return early: a highlight that clears
  // (the playhead moved before the first cue) must not leave a correction for
  // the old cue pending, or the view scrolls to a cue that is no longer lit.
  useEffect(() => {
    cancelAlignments();
    if (activeSegmentIndex === null || !followingRef.current) return;
    beginAutoScroll();
    alignToVisible(activeSegmentIndex, 'smooth');
    scheduleAlignment(activeSegmentIndex);
  }, [activeSegmentIndex, beginAutoScroll, alignToVisible, scheduleAlignment, cancelAlignments]);

  // Space toggles playback and `s` re-syncs the view, from anywhere in the
  // reader. Space defers to a focused control (so it activates that control
  // rather than double-firing); `s` is not a native button key, so it still
  // works while the transport has focus. Both stay out of text fields. Bound
  // once a player exists, so a markdown lesson keeps both keys.
  useEffect(() => {
    if (!playerReady) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (event.key === ' ') {
        if (target?.closest('button, [role="menuitem"], [role="menuitemradio"]')) return;
        event.preventDefault();
        toggle();
        return;
      }
      if (event.key.toLowerCase() === 's') {
        event.preventDefault();
        resumeFollow();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [playerReady, toggle, resumeFollow]);

  return {
    playerRef,
    prefs,
    setPref,
    activeSegmentIndex,
    playing,
    isFollowing,
    playerReady,
    onTime,
    onStateChange,
    onPlayerReady,
    onManualScroll,
    isAutoScrolling,
    anchorAt,
    resumeFollow,
    toggle,
    pauseForLookup,
    resumeAfterLookup,
  };
}
