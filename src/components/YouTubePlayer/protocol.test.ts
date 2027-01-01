import { describe, expect, it } from 'vitest';
import { isPlayingState, parsePlayerMessage } from './protocol';

const envelope = (payload: unknown) => JSON.stringify(payload);

describe('parsePlayerMessage', () => {
  it('reads a position and state from an infoDelivery snapshot', () => {
    const message = parsePlayerMessage(
      envelope({ event: 'infoDelivery', info: { currentTime: 12.5, playerState: 1 } }),
    );
    expect(message).toEqual({ ready: false, delivery: true, seconds: 12.5, state: 'playing' });
  });

  it('reads the first snapshot from initialDelivery', () => {
    const message = parsePlayerMessage(
      envelope({ event: 'initialDelivery', info: { currentTime: 0, playerState: 5 } }),
    );
    expect(message).toEqual({ ready: false, delivery: true, seconds: 0, state: 'cued' });
  });

  it('reports a state change with no position', () => {
    const message = parsePlayerMessage(envelope({ event: 'onStateChange', info: 2 }));
    expect(message).toEqual({ ready: false, delivery: false, state: 'paused' });
  });

  it('asks to be listened to again on ready', () => {
    expect(parsePlayerMessage(envelope({ event: 'onReady' }))).toEqual({
      ready: true,
      delivery: false,
    });
    expect(parsePlayerMessage(envelope({ event: 'readyToListen' }))).toEqual({
      ready: true,
      delivery: false,
    });
  });

  it('ignores foreign, malformed, and unknown messages', () => {
    expect(parsePlayerMessage(envelope({ event: 'onError', info: 150 }))).toEqual({
      ready: false,
      delivery: false,
    });
    expect(parsePlayerMessage('not json')).toEqual({ ready: false, delivery: false });
    expect(parsePlayerMessage(42)).toEqual({ ready: false, delivery: false });
    expect(parsePlayerMessage(null)).toEqual({ ready: false, delivery: false });
    // A state code YouTube does not define is not a transition.
    expect(parsePlayerMessage(envelope({ event: 'onStateChange', info: 99 }))).toEqual({
      ready: false,
      delivery: false,
    });
  });

  it('keeps a snapshot with a bad position but a good state', () => {
    const message = parsePlayerMessage(
      envelope({ event: 'infoDelivery', info: { currentTime: 'nope', playerState: 3 } }),
    );
    expect(message).toEqual({ ready: false, delivery: true, state: 'buffering' });
  });
});

describe('isPlayingState', () => {
  it('counts buffering as playing, so the follow never stalls on a rebuffer', () => {
    expect(isPlayingState('playing')).toBe(true);
    expect(isPlayingState('buffering')).toBe(true);
    expect(isPlayingState('paused')).toBe(false);
    expect(isPlayingState('ended')).toBe(false);
    expect(isPlayingState(null)).toBe(false);
  });
});
