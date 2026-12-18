import '../test-guard';
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { db } from '../db';
import { resetTtsCache } from '../lib/tts-cache';
import {
  clampOpenAiTtsSpeed,
  openAiTtsConfigFromEnv,
  openAiTtsVoiceFor,
  parseTtsVoices,
} from '../lib/tts-openai';
import app from './tts';

// The OpenAI-compatible speech backend (#663): TTS_URL and its related variables.

const TTS_ENV = [
  'TTS_URL',
  'TTS_API_KEY',
  'TTS_MODEL',
  'TTS_VOICE',
  'TTS_SEND_LANGUAGE',
  'TTS_CACHE',
  'GOOGLE_CLOUD_API_KEY',
] as const;
const saved = Object.fromEntries(TTS_ENV.map((key) => [key, process.env[key]]));
const originalFetch = globalThis.fetch;
const MP3 = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00]); // "ID3" header bytes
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
  db.prepare(
    "DELETE FROM usage_counters WHERE userId = 'local' AND metric = 'ttsCharsPerMonth'",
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

  test('the speed stays in the OpenAI range', () => {
    expect(clampOpenAiTtsSpeed(0.1)).toBe(0.25);
    expect(clampOpenAiTtsSpeed(0.9)).toBe(0.9);
    expect(clampOpenAiTtsSpeed(9)).toBe(4);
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
    expect(await response.json()).toEqual({ audioContent: MP3_BASE64, contentType: 'audio/mp3' });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('http://tts.test:8880/v1/audio/speech');
    expect(calls[0].headers.get('Authorization')).toBe('Bearer secret-token');
    expect(calls[0].body).toEqual({
      model: 'kokoro',
      input: 'Hola, ¿qué tal?',
      voice: 'ef_dora',
      speed: 1.2,
      response_format: 'mp3',
    });
    expect(ttsUsage()).toBe('Hola, ¿qué tal?'.length);
  });

  test('the defaults are tts-1, alloy, no key and no language field', async () => {
    const calls = stubSpeechServer();
    await speak({ text: 'Guten Tag', language: 'de' });
    expect(calls[0].headers.get('Authorization')).toBeNull();
    expect(calls[0].body).toEqual({
      model: 'tts-1',
      input: 'Guten Tag',
      voice: 'alloy',
      speed: 0.9,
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
      cached: true,
    });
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
