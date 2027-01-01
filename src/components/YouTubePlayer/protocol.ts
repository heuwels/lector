/**
 * The raw postMessage protocol of the YouTube iframe player. The embedder
 * subscribes by sending `{event:'listening'}`; the player then pushes
 * `infoDelivery` snapshots and `onStateChange` events. This mirrors what
 * YouTube's own `www-widgetapi.js` does, so the reader can read playback
 * position and state without loading that external script (#334, #827).
 */

/** Player states as YouTube reports them (YT.PlayerState). */
export type YouTubePlayerState =
  | 'unstarted'
  | 'ended'
  | 'playing'
  | 'paused'
  | 'buffering'
  | 'cued';

const STATE_BY_CODE: Record<string, YouTubePlayerState> = {
  '-1': 'unstarted',
  '0': 'ended',
  '1': 'playing',
  '2': 'paused',
  '3': 'buffering',
  '5': 'cued',
};

export interface PlayerMessage {
  /** The player asked to be listened to again (`onReady`/`readyToListen`). */
  ready: boolean;
  /** A handshake or playerInfo snapshot arrived: the poll can stop. */
  delivery: boolean;
  /** Playback position in seconds, when the message carried one. */
  seconds?: number;
  /** Player state, when the message carried one. */
  state?: YouTubePlayerState;
}

const IGNORED: PlayerMessage = { ready: false, delivery: false };

/** True while the player is actually advancing: `buffering` still follows. */
export function isPlayingState(state: YouTubePlayerState | null): boolean {
  return state === 'playing' || state === 'buffering';
}

export function parsePlayerMessage(raw: unknown): PlayerMessage {
  if (typeof raw !== 'string') return IGNORED;
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return IGNORED;
  }
  if (!payload || typeof payload !== 'object') return IGNORED;

  const event = (payload as { event?: unknown }).event;
  if (event === 'onReady' || event === 'readyToListen') {
    return { ready: true, delivery: false };
  }

  const info = (payload as { info?: unknown }).info;
  if (event === 'onStateChange') {
    const state = stateFromCode(info);
    return state ? { ready: false, delivery: false, state } : IGNORED;
  }
  if (event !== 'initialDelivery' && event !== 'infoDelivery') return IGNORED;
  if (!info || typeof info !== 'object') return { ready: false, delivery: true };

  const snapshot = info as { currentTime?: unknown; playerState?: unknown };
  const message: PlayerMessage = { ready: false, delivery: true };
  if (typeof snapshot.currentTime === 'number' && Number.isFinite(snapshot.currentTime)) {
    message.seconds = snapshot.currentTime;
  }
  const state = stateFromCode(snapshot.playerState);
  if (state) message.state = state;
  return message;
}

function stateFromCode(code: unknown): YouTubePlayerState | undefined {
  if (typeof code !== 'number') return undefined;
  return STATE_BY_CODE[String(code)];
}
