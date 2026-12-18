import '../test-guard';
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { db } from '../db';
import { resetTtsCache } from '../lib/tts-cache';
import {
  applySpeechChoice,
  loadSpeechCatalog,
  resetAcceptedFormats,
  resetSpeechCatalogCache,
  clampPlaybackRate,
  openAiTtsConfigFromEnv,
  openAiTtsVoiceFor,
  parseTtsFormat,
  parseTtsVoices,
  sniffAudioContentType,
} from '../lib/tts-openai';
import app from './tts';

// The OpenAI-compatible speech backend (#663): TTS_URL and its related variables.

const TTS_ENV = [
  'TTS_URL',
  'TTS_API_KEY',
  'TTS_MODEL',
  'TTS_VOICE',
  'TTS_FORMAT',
  'TTS_SEND_LANGUAGE',
  'TTS_CACHE',
  'GOOGLE_CLOUD_API_KEY',
] as const;
const saved = Object.fromEntries(TTS_ENV.map((key) => [key, process.env[key]]));
const originalFetch = globalThis.fetch;
// "ID3" then padding: the first bytes of an MP3 file with a tag.
const MP3 = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
// "RIFF" + size + "WAVE": the first bytes of a WAV file.
const WAV = new Uint8Array([...Buffer.from('RIFF'), 0x24, 0, 0, 0, ...Buffer.from('WAVEfmt ')]);
const MP3_BASE64 = Buffer.from(MP3).toString('base64');

function ttsUsage(): number | null {
  const row = db
    .prepare(
      "SELECT value FROM usage_counters WHERE userId = 'local' AND metric = 'ttsCharsPerMonth'",
    )
    .get() as { value: number } | undefined;
  return row?.value ?? null;
}

interface Captured {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

/** Replace fetch with a speech server that records each request. */
function stubSpeechServer(respond: () => Response = () => new Response(MP3)): Captured[] {
  const calls: Captured[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    calls.push({
      url: request.url,
      headers: request.headers,
      body: (await request.json()) as Record<string, unknown>,
    });
    return respond();
  }) as unknown as typeof fetch;
  return calls;
}

const speak = (body: Record<string, unknown>) =>
  app.request('/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  for (const key of TTS_ENV) delete process.env[key];
  process.env.TTS_URL = 'http://tts.test:8880';
  process.env.TTS_CACHE = '0';
  resetTtsCache();
  resetSpeechCatalogCache();
  resetAcceptedFormats();
  db.prepare(
    "DELETE FROM usage_counters WHERE userId = 'local' AND metric = 'ttsCharsPerMonth'",
  ).run();
  db.prepare(
    "DELETE FROM settings WHERE userId = 'local' AND key IN ('ttsModel', 'ttsVoices')",
  ).run();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

afterAll(() => {
  for (const key of TTS_ENV) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  resetTtsCache();
});

describe('TTS_VOICE and the config', () => {
  test('one voice applies to each language', () => {
    const parsed = parseTtsVoices('nova');
    expect(parsed.defaultVoice).toBe('nova');
    expect(parsed.voices.size).toBe(0);
  });

  test('a map gives a voice per language, with an optional default', () => {
    const parsed = parseTtsVoices(' es:ef_dora , FR:ff_siwis, nova ,de:');
    expect(parsed.voices.get('es')).toBe('ef_dora');
    expect(parsed.voices.get('fr')).toBe('ff_siwis');
    expect(parsed.voices.size).toBe(2);
    expect(parsed.defaultVoice).toBe('nova');
  });

  test('a voice name with a colon is a voice, not a map entry', () => {
    const one = parseTtsVoices('de-DE-Grant:MAI-Voice-2.1-Flash');
    expect(one.voices.size).toBe(0);
    expect(one.defaultVoice).toBe('de-DE-Grant:MAI-Voice-2.1-Flash');

    const mapped = parseTtsVoices('de:de-DE-Grant:MAI-Voice-2.1-Flash,en-US-Harper:MAI-Voice-2.1');
    expect(mapped.voices.get('de')).toBe('de-DE-Grant:MAI-Voice-2.1-Flash');
    expect(mapped.defaultVoice).toBe('en-US-Harper:MAI-Voice-2.1');
  });

  test('no value gives the alloy default', () => {
    expect(parseTtsVoices(undefined).defaultVoice).toBe('alloy');
  });

  test('no TTS_URL means the backend is off', () => {
    expect(openAiTtsConfigFromEnv({})).toBeNull();
    expect(openAiTtsConfigFromEnv({ TTS_URL: '  ' })).toBeNull();
  });

  test('the base URL works with or without /v1 and a final slash', () => {
    for (const url of ['http://h:1', 'http://h:1/', 'http://h:1/v1', 'http://h:1/v1/']) {
      expect(openAiTtsConfigFromEnv({ TTS_URL: url })?.baseUrl).toBe('http://h:1');
    }
  });

  test('the voice for a language falls to the default', () => {
    const cfg = openAiTtsConfigFromEnv({ TTS_URL: 'http://h', TTS_VOICE: 'es:dora,nova' })!;
    expect(openAiTtsVoiceFor(cfg, 'es')).toBe('dora');
    expect(openAiTtsVoiceFor(cfg, 'de')).toBe('nova');
  });

  test('the playback rate stays in a range that a browser accepts', () => {
    expect(clampPlaybackRate(0.1)).toBe(0.25);
    expect(clampPlaybackRate(0.9)).toBe(0.9);
    expect(clampPlaybackRate(9)).toBe(4);
  });

  test('TTS_FORMAT: unset is automatic, and an unknown value is an error', () => {
    expect(parseTtsFormat(undefined)).toBeNull();
    expect(parseTtsFormat(' WAV ')).toBe('wav');
    expect(() => parseTtsFormat('midi')).toThrow('Invalid TTS_FORMAT');
  });

  test('the first bytes give the MIME type', () => {
    expect(sniffAudioContentType(MP3)).toBe('audio/mp3');
    expect(sniffAudioContentType(WAV)).toBe('audio/wav');
    // A raw MPEG frame with no ID3 tag, as Kokoro returns.
    const frame = new Uint8Array(16);
    frame.set([0xff, 0xf3, 0x84]);
    expect(sniffAudioContentType(frame)).toBe('audio/mp3');
    expect(sniffAudioContentType(new Uint8Array(16))).toBeNull();
    expect(sniffAudioContentType(new Uint8Array(2))).toBeNull();
  });
});

describe('POST /api/tts with TTS_URL', () => {
  test('sends an OpenAI speech request and returns the MP3', async () => {
    process.env.TTS_MODEL = 'kokoro';
    process.env.TTS_VOICE = 'es:ef_dora,alloy';
    process.env.TTS_API_KEY = 'secret-token';
    process.env.GOOGLE_CLOUD_API_KEY = 'google-test-key'; // TTS_URL wins over Google
    const calls = stubSpeechServer();

    const response = await speak({ text: 'Hola, ¿qué tal?', language: 'es', rate: 1.2 });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      audioContent: MP3_BASE64,
      contentType: 'audio/mp3',
      playbackRate: 1.2,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('http://tts.test:8880/v1/audio/speech');
    expect(calls[0].headers.get('Authorization')).toBe('Bearer secret-token');
    expect(calls[0].body).toEqual({
      model: 'kokoro',
      input: 'Hola, ¿qué tal?',
      voice: 'ef_dora',
      response_format: 'mp3',
    });
    expect(ttsUsage()).toBe('Hola, ¿qué tal?'.length);
  });

  test('the request has no speed field, because some models reject it', async () => {
    const calls = stubSpeechServer();
    const response = await speak({ text: 'Hola', language: 'es', rate: 9 });
    expect('speed' in calls[0].body).toBe(false);
    expect(((await response.json()) as { playbackRate: number }).playbackRate).toBe(4);
  });

  test('a server that refuses mp3 gets one more request for wav', async () => {
    const calls: Captured[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const body = (await request.json()) as Record<string, unknown>;
      calls.push({ url: request.url, headers: request.headers, body });
      return body.response_format === 'mp3'
        ? new Response('{"error":{"message":"response_format \\"mp3\\" is not supported"}}', {
            status: 400,
          })
        : new Response(WAV);
    }) as unknown as typeof fetch;

    const response = await speak({ text: 'Hola', language: 'es' });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { contentType: string }).contentType).toBe('audio/wav');
    expect(calls.map((call) => call.body.response_format)).toEqual(['mp3', 'wav']);
    expect(ttsUsage()).toBe('Hola'.length);

    // The next sentence starts with wav: no second refused request.
    await speak({ text: 'Adiós', language: 'es' });
    expect(calls.map((call) => call.body.response_format)).toEqual(['mp3', 'wav', 'wav']);
  });

  test('TTS_FORMAT asks for that format only', async () => {
    process.env.TTS_FORMAT = 'wav';
    const calls = stubSpeechServer(() => new Response('no', { status: 400 }));
    expect((await speak({ text: 'Hola', language: 'es' })).status).toBe(502);
    expect(calls.map((call) => call.body.response_format)).toEqual(['wav']);
  });

  test('a failure that is not a refused request does not try a second format', async () => {
    const calls = stubSpeechServer(() => new Response('down', { status: 503 }));
    expect((await speak({ text: 'Hola', language: 'es' })).status).toBe(502);
    expect(calls).toHaveLength(1);
  });

  test('the defaults are tts-1, alloy, no key and no language field', async () => {
    const calls = stubSpeechServer();
    await speak({ text: 'Guten Tag', language: 'de' });
    expect(calls[0].headers.get('Authorization')).toBeNull();
    expect(calls[0].body).toEqual({
      model: 'tts-1',
      input: 'Guten Tag',
      voice: 'alloy',
      response_format: 'mp3',
    });
  });

  test('TTS_SEND_LANGUAGE=1 adds the language field', async () => {
    process.env.TTS_SEND_LANGUAGE = '1';
    const calls = stubSpeechServer();
    await speak({ text: 'Bonjour', language: 'fr' });
    expect(calls[0].body.language).toBe('fr');
  });

  test('a server error gives 502 with the browser fallback, and refunds the usage', async () => {
    stubSpeechServer(() => new Response('model not loaded', { status: 500 }));
    const response = await speak({ text: 'Hola', language: 'es' });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'TTS server error', fallback: true });
    expect(ttsUsage()).toBe(0);
  });

  test('an empty body is an error, not silent audio', async () => {
    stubSpeechServer(() => new Response(new Uint8Array()));
    const response = await speak({ text: 'Hola', language: 'es' });
    expect(response.status).toBe(502);
  });

  test('a replay comes from the cache with no second request', async () => {
    delete process.env.TTS_CACHE;
    resetTtsCache();
    const calls = stubSpeechServer();
    const text = `cache-${Date.now()}`;

    expect((await speak({ text, language: 'es' })).status).toBe(200);
    const second = await speak({ text, language: 'es' });
    expect(await second.json()).toEqual({
      audioContent: MP3_BASE64,
      contentType: 'audio/mp3',
      playbackRate: 0.9,
      cached: true,
    });
    expect(calls).toHaveLength(1);

    // The rate is not in the cache key: the browser applies it.
    const faster = await speak({ text, language: 'es', rate: 1.5 });
    expect(((await faster.json()) as { cached: boolean }).cached).toBe(true);
    expect(calls).toHaveLength(1);

    // A different model is a different cache entry.
    process.env.TTS_MODEL = 'other-model';
    expect((await speak({ text, language: 'es' })).status).toBe(200);
    expect(calls).toHaveLength(2);
  });

  test('a language with no voice stays silent', async () => {
    const calls = stubSpeechServer();
    const response = await speak({ text: 'בראשית', language: 'hbo' });
    expect(response.status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  test('an eSpeak-only language uses the server only with its own TTS_VOICE entry', async () => {
    process.env.TTS_VOICE = 'eo:eo_voice';
    const calls = stubSpeechServer();
    const response = await speak({ text: 'Saluton', language: 'eo' });
    expect(response.status).toBe(200);
    expect(calls[0].body.voice).toBe('eo_voice');
  });
});

describe('the model and the voice from Settings', () => {
  const setSetting = (key: string, value: unknown) =>
    db
      .prepare(
        "INSERT INTO settings (userId, key, value) VALUES ('local', ?, ?) ON CONFLICT(userId, key) DO UPDATE SET value = excluded.value",
      )
      .run(key, JSON.stringify(value));

  /** A speech server that also answers the two catalog paths. */
  function stubCatalogServer(): string[] {
    const paths: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      paths.push(url.pathname + url.search);
      if (url.pathname === '/v1/models') {
        return Response.json({
          data: [
            { id: 'vendor/zeta', name: 'Zeta', supported_voices: ['z1', 'z2'] },
            { id: 'vendor/alpha', supported_voices: [{ id: 'a1' }, { name: 'a2' }, 7] },
            { name: 'no id' },
          ],
        });
      }
      if (url.pathname === '/v1/audio/voices') return Response.json({ voices: ['shared'] });
      return new Response(MP3);
    }) as unknown as typeof fetch;
    return paths;
  }

  test('the choice of the account replaces the environment', async () => {
    process.env.TTS_MODEL = 'env-model';
    process.env.TTS_VOICE = 'env-voice';
    setSetting('ttsModel', 'vendor/zeta');
    setSetting('ttsVoices', { es: 'z2' });
    const calls = stubSpeechServer();

    await speak({ text: 'Hola', language: 'es' });
    expect(calls[0].body.model).toBe('vendor/zeta');
    expect(calls[0].body.voice).toBe('z2');

    // A language with no voice in Settings keeps the voice of the environment.
    await speak({ text: 'Bonjour', language: 'fr' });
    expect(calls[1].body.voice).toBe('env-voice');
  });

  test('applySpeechChoice ignores an empty choice', () => {
    const cfg = openAiTtsConfigFromEnv({ TTS_URL: 'http://h', TTS_MODEL: 'm', TTS_VOICE: 'v' })!;
    const same = applySpeechChoice(cfg, { model: '', voices: { es: '' } });
    expect(same.model).toBe('m');
    expect(openAiTtsVoiceFor(same, 'es')).toBe('v');
  });

  test('GET /options gives the choice in use and the lists of the server', async () => {
    process.env.TTS_MODEL = 'vendor/alpha';
    setSetting('ttsVoices', { es: 'a2' });
    const paths = stubCatalogServer();

    const response = await app.request('/options?language=es');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      configurable: true,
      language: 'es',
      model: 'vendor/alpha',
      voice: 'a2',
      models: [
        { id: 'vendor/alpha', name: 'vendor/alpha', voices: ['a1', 'a2'] },
        { id: 'vendor/zeta', name: 'Zeta', voices: ['z1', 'z2'] },
      ],
      voices: ['shared'],
    });
    expect(paths.sort()).toEqual(['/v1/audio/voices', '/v1/models?output_modalities=speech']);

    // The lists stay in memory: a second read makes no request.
    await app.request('/options?language=es');
    expect(paths).toHaveLength(2);
  });

  test('a server with no lists still gives the choice in use', async () => {
    globalThis.fetch = (async () =>
      new Response('nope', { status: 404 })) as unknown as typeof fetch;
    const cfg = openAiTtsConfigFromEnv({ TTS_URL: 'http://h' })!;
    expect(await loadSpeechCatalog(cfg)).toEqual({ models: [], voices: [] });

    const body = (await (await app.request('/options?language=es')).json()) as {
      configurable: boolean;
      model: string;
    };
    expect(body.configurable).toBe(true);
    expect(body.model).toBe('tts-1');
  });

  test('not configurable with no TTS_URL, or for a language with no server voice', async () => {
    stubCatalogServer();
    expect(await (await app.request('/options?language=eo')).json()).toEqual({
      configurable: false,
    });
    expect(await (await app.request('/options?language=hbo')).json()).toEqual({
      configurable: false,
    });
    delete process.env.TTS_URL;
    expect(await (await app.request('/options?language=es')).json()).toEqual({
      configurable: false,
    });
  });
});
