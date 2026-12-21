import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Which engine a speaker button uses for each kind of language pack. The
// Esperanto spec in e2e/ clicked the speaker and read the reply of /api/tts.
// The API test `tts.test.ts` asserts the real eSpeak audio. This file asserts
// that the client sends the text to the server and not to a browser voice.

const state = vi.hoisted(() => ({ language: 'eo' }));
const apiFetch = vi.hoisted(() => vi.fn());

vi.mock('./data-layer', () => ({
  getActiveLanguage: () => state.language,
  getEntitlements: async () => null,
}));

vi.mock('./api-base', () => ({
  apiFetch,
  lectorMode: () => 'selfhost',
}));

import { canSpeak, hasAudio, speak } from './tts';

const played: string[] = [];
const browserSpeak = vi.fn();

class FakeAudio {
  currentTime = 0;
  constructor(public src: string) {}
  play() {
    played.push(this.src);
  }
  pause() {}
}

beforeEach(() => {
  played.length = 0;
  apiFetch.mockReset();
  browserSpeak.mockReset();
  vi.stubGlobal('Audio', FakeAudio);
  vi.stubGlobal('window', { speechSynthesis: { cancel: vi.fn(), speak: browserSpeak } });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('speak for a language with only a server voice', () => {
  it.each(['eo', 'gd'])('%s plays the audio that /api/tts returns', async (language) => {
    state.language = language;
    apiFetch.mockResolvedValue({
      json: async () => ({ contentType: 'audio/wav', audioContent: 'UklGRg==' }),
    });

    expect(canSpeak()).toBe(true);
    await speak('ĝardeno', 1);

    expect(apiFetch).toHaveBeenCalledTimes(1);
    const [path, init] = apiFetch.mock.calls[0] as [string, RequestInit];
    expect(path).toBe('/api/tts');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ text: 'ĝardeno', rate: 1, language });
    expect(played).toEqual(['data:audio/wav;base64,UklGRg==']);
    expect(browserSpeak).not.toHaveBeenCalled();
  });

  it('does not use a browser voice when the server fails', async () => {
    state.language = 'eo';
    apiFetch.mockResolvedValue({ json: async () => ({ fallback: true }) });

    await speak('ĝardeno', 1);

    expect(played).toEqual([]);
    expect(browserSpeak).not.toHaveBeenCalled();
  });
});

describe('speak for a language without audio', () => {
  it.each(['la', 'hbo'])('%s makes no server call and no sound', async (language) => {
    state.language = language;

    expect(hasAudio()).toBe(false);
    expect(canSpeak()).toBe(false);
    await speak('Gallia', 1);

    expect(apiFetch).not.toHaveBeenCalled();
    expect(played).toEqual([]);
    expect(browserSpeak).not.toHaveBeenCalled();
  });
});
