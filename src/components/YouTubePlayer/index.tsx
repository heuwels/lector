'use client';

import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { useTranslations } from '@/i18n';
import { cn } from '@/lib/utils';
import { isPlayingState, parsePlayerMessage, type YouTubePlayerState } from './protocol';

/** A seek request. `nonce` changes on every click so seeking to the same
 *  timestamp twice still re-fires the effect. */
export interface SeekTarget {
  seconds: number;
  nonce: number;
}

/** Playback controls the reader drives through the imperative handle. */
export interface YouTubePlayerHandle {
  play: () => void;
  pause: () => void;
  toggle: () => void;
  /** Move the playhead without touching play/pause state. */
  seekTo: (seconds: number) => void;
}

interface YouTubePlayerProps {
  videoId: string;
  /** Seconds to start from, from the lesson's stored progress. */
  startAt?: number;
  seekTarget: SeekTarget | null;
  /** Playback position in seconds, reported while the player is attached. */
  onTime?: (seconds: number) => void;
  /** Play/pause/buffering transitions, reported as they happen. */
  onStateChange?: (playing: boolean) => void;
  /** Called once the player accepts commands, so controls can enable. */
  onReady?: () => void;
  /** Sizing and spacing, merged over the default 16:9 box. */
  className?: string;
  ref?: Ref<YouTubePlayerHandle>;
}

/**
 * An embedded YouTube player driven purely by the iframe's postMessage command
 * API (`enablejsapi=1`). We deliberately do NOT load YouTube's external
 * `iframe_api` script — that keeps the reader self-contained and lets tests run
 * without any third-party network dependency. The video is streamed by
 * YouTube in the iframe; Lector never downloads or hosts it (#334).
 *
 * Position and state come back over the same channel: the embedder sends
 * `{event:'listening'}` and the player pushes `infoDelivery` snapshots and
 * `onStateChange` events (see ./protocol.ts). The handshake repeats until the
 * first snapshot lands, because the player drops commands while it is booting.
 *
 * `data-seek-seconds` mirrors the last seek target so end-to-end tests can
 * assert that a transcript click drove the player without reaching across the
 * cross-origin iframe boundary.
 */
export default function YouTubePlayer({
  videoId,
  startAt = 0,
  seekTarget,
  onTime,
  onStateChange,
  onReady,
  className,
  ref,
}: YouTubePlayerProps) {
  const t = useTranslations('reader.youtube');
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<YouTubePlayerState | null>(null);

  // Latest callbacks, so the message listener and the handshake interval are
  // installed once instead of on every render.
  const handlers = useRef({ onTime, onStateChange, onReady });
  useEffect(() => {
    handlers.current = { onTime, onStateChange, onReady };
  }, [onTime, onStateChange, onReady]);

  // A toggle flips whatever state the player last reported.
  const playingRef = useRef(false);

  // The delayed hold that keeps the restored position in place. A learner who
  // starts playback inside that window cancels it, so the pause never lands on
  // a video they have just started. Declared before the message listener, which
  // reads it to tell a learner's press from the restore seek's own autoplay.
  const holdTimer = useRef<number | null>(null);
  // Whether the player has reported paused since the hold was armed. The
  // restore seek's own autoplay also reports playing, so only a playing report
  // that follows a paused one counts as a learner's press.
  const heldPausedRef = useRef(false);
  const cancelHold = useCallback(() => {
    if (holdTimer.current === null) return;
    window.clearTimeout(holdTimer.current);
    holdTimer.current = null;
  }, []);

  const post = useCallback((payload: Record<string, unknown>) => {
    iframeRef.current?.contentWindow?.postMessage(JSON.stringify(payload), '*');
  }, []);
  const command = useCallback(
    (func: string, args: unknown[] = []) => post({ event: 'command', func, args }),
    [post],
  );

  // Re-arm the `listening` handshake until a snapshot arrives. The reader
  // remounts this component per video (keyed), so the initial state is fresh.
  const stopListening = useRef<(() => void) | null>(null);
  useEffect(() => {
    playingRef.current = false;
    const listen = () => post({ event: 'listening' });
    listen();
    const timer = setInterval(listen, 500);
    const stop = () => {
      clearInterval(timer);
      stopListening.current = null;
    };
    stopListening.current = stop;
    return stop;
  }, [videoId, post]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const message = parsePlayerMessage(event.data);
      if (message.delivery) {
        stopListening.current?.();
        setReady(true);
      }
      if (message.ready) post({ event: 'listening' });
      if (message.seconds !== undefined) handlers.current.onTime?.(message.seconds);
      if (message.state !== undefined) {
        setState(message.state);
        playingRef.current = isPlayingState(message.state);
        // The iframe's own Play control reaches no handler, so its playing
        // report is the only sign of a press inside the hold window. One that
        // follows the restore's paused report is a press; the autoplay that
        // runs ahead of that pause is not, and must not cancel the hold.
        if (holdTimer.current !== null) {
          if (playingRef.current) {
            if (heldPausedRef.current) cancelHold();
          } else {
            heldPausedRef.current = true;
          }
        }
        handlers.current.onStateChange?.(playingRef.current);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [post, cancelHold]);

  useEffect(() => {
    if (!ready) return;
    handlers.current.onReady?.();
  }, [ready]);

  // The stored position, read once: later prop changes must not re-seek a video
  // the learner is already watching.
  const resumeAt = useRef(startAt);
  // Restore the stored position the first time the player accepts commands.
  // Only once, so a resume never fights the learner's own seeks.
  const restored = useRef(false);
  useEffect(() => {
    if (!ready || restored.current) return;
    restored.current = true;
    // A freshly attached player autoplays. The reader starts it only on a click
    // or a cue, so hold it paused until then.
    if (resumeAt.current > 0) {
      command('seekTo', [resumeAt.current, true]);
      command('pauseVideo');
      // The seek needs a moment to land before the pause holds it in place.
      heldPausedRef.current = false;
      holdTimer.current = window.setTimeout(() => {
        holdTimer.current = null;
        command('pauseVideo');
      }, 250);
      return;
    }
    command('pauseVideo');
  }, [ready, command]);

  useEffect(() => cancelHold, [cancelHold]);

  useImperativeHandle(
    ref,
    (): YouTubePlayerHandle => ({
      play: () => {
        cancelHold();
        command('playVideo');
      },
      pause: () => {
        cancelHold();
        command('pauseVideo');
      },
      toggle: () => {
        cancelHold();
        command(playingRef.current ? 'pauseVideo' : 'playVideo');
      },
      seekTo: (seconds) => command('seekTo', [Math.max(0, seconds), true]),
    }),
    [command, cancelHold],
  );

  useEffect(() => {
    if (!seekTarget || !iframeRef.current?.contentWindow) return;
    // Seek, then play — matches YouTube's own "click a chapter" behaviour.
    cancelHold();
    command('seekTo', [Math.max(0, seekTarget.seconds), true]);
    command('playVideo');
  }, [seekTarget, command, cancelHold]);

  const src = `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?enablejsapi=1&rel=0`;

  return (
    <div
      data-testid="yt-player"
      data-video-id={videoId}
      data-seek-seconds={seekTarget ? Math.max(0, Math.floor(seekTarget.seconds)) : ''}
      data-player-state={state ?? ''}
      className={cn(
        'aspect-video w-full overflow-hidden rounded-xl border border-border bg-black',
        className,
      )}
    >
      <iframe
        ref={iframeRef}
        className="h-full w-full"
        src={src}
        title={t('playerTitle')}
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
        allowFullScreen
      />
    </div>
  );
}
