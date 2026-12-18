/**
 * Text-to-speech through an OpenAI-compatible server (#663): any backend that
 * serves `POST /v1/audio/speech`. Examples are Speaches, Kokoro-FastAPI,
 * OpenedAI Speech, and OpenAI. It mirrors the ASR setup in
 * `lib/transcription/`: a base URL, an optional key, and a model name.
 *
 *   TTS_URL            base URL. Setting it turns this backend on.
 *   TTS_API_KEY        optional bearer token.
 *   TTS_MODEL          model name in the request. Default `tts-1`.
 *   TTS_VOICE          one voice for each language, or a map with an optional
 *                      default: `alloy`, or `es:ef_dora,fr:ff_siwis,alloy`.
 *                      A map key is a Lector language code.
 *   TTS_FORMAT         the audio format in the request: `mp3`, `wav`, `opus`,
 *                      `aac` or `flac`. Unset asks for `mp3`, then for `wav`
 *                      when the server refuses `mp3`. Some models give only
 *                      `wav`.
 *   TTS_SEND_LANGUAGE  `1` adds a `language` field to the request. Some
 *                      multilingual servers need it. OpenAI does not accept it.
 */

import { isValidLanguageCode } from './languages';

const DEFAULT_MODEL = 'tts-1';
const DEFAULT_VOICE = 'alloy';
// A word or a sentence is a short job. A local model can load from cold on
// the first request, so the limit is generous.
const DEFAULT_TIMEOUT_MS = 60_000;

/** The formats of the OpenAI speech API that a browser can play, with their MIME types. */
const FORMAT_CONTENT_TYPES = {
  mp3: 'audio/mp3',
  wav: 'audio/wav',
  opus: 'audio/ogg',
  aac: 'audio/aac',
  flac: 'audio/flac',
} as const;
export type OpenAiTtsFormat = keyof typeof FORMAT_CONTENT_TYPES;

/** The formats to try, in order, when TTS_FORMAT is not set. */
const AUTO_FORMATS: readonly OpenAiTtsFormat[] = ['mp3', 'wav'];

/** Parse TTS_FORMAT. Unset gives null. An unknown value stops the request with a clear error. */
export function parseTtsFormat(raw: string | undefined): OpenAiTtsFormat | null {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === '') return null;
  if (value in FORMAT_CONTENT_TYPES) return value as OpenAiTtsFormat;
  throw new Error(
    `Invalid TTS_FORMAT "${raw}". Use one of: ${Object.keys(FORMAT_CONTENT_TYPES).join(', ')}.`,
  );
}

/**
 * The MIME type of audio bytes, from their first bytes. The route does not
 * trust the format that it asked for, because the cache can hold audio from
 * an earlier format. Null for bytes that it does not know.
 */
export function sniffAudioContentType(bytes: Uint8Array): string | null {
  const ascii = (start: number, length: number) =>
    String.fromCharCode(...bytes.subarray(start, start + length));
  if (bytes.byteLength < 12) return null;
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WAVE') return 'audio/wav';
  if (ascii(0, 3) === 'ID3') return 'audio/mp3';
  if (ascii(0, 4) === 'OggS') return 'audio/ogg';
  if (ascii(0, 4) === 'fLaC') return 'audio/flac';
  // An MPEG audio frame or an ADTS (AAC) frame starts with 11 or 12 set bits.
  if (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) return 'audio/aac';
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return 'audio/mp3';
  return null;
}
// The request has no `speed` field. Some models reject it, for example the
// Gemini speech models on OpenRouter. The route returns the rate as
// `playbackRate`, and the browser applies it. One cache entry then serves
// each rate.
const MIN_PLAYBACK_RATE = 0.25;
const MAX_PLAYBACK_RATE = 4.0;

export interface OpenAiTtsConfig {
  baseUrl: string;
  apiKey?: string;
  model: string;
  /** Voice per language code, from the `code:voice` entries of TTS_VOICE. */
  voices: ReadonlyMap<string, string>;
  /** The voice for a language with no entry in `voices`. */
  defaultVoice: string;
  /** The format from TTS_FORMAT, or null to try `mp3` and then `wav`. */
  format: OpenAiTtsFormat | null;
  sendLanguage: boolean;
  timeoutMs: number;
}

type Env = Record<string, string | undefined>;

/** Parse TTS_VOICE: `alloy`, or `es:voice1,fr:voice2`, or the two together. */
export function parseTtsVoices(raw: string | undefined): {
  voices: Map<string, string>;
  defaultVoice: string;
} {
  const voices = new Map<string, string>();
  let defaultVoice = DEFAULT_VOICE;
  for (const entry of (raw ?? '').split(',')) {
    const item = entry.trim();
    if (!item) continue;
    const colon = item.indexOf(':');
    const code = colon === -1 ? '' : item.slice(0, colon).trim().toLowerCase();
    // Some voice names contain a colon, for example
    // `de-DE-Grant:MAI-Voice-2.1-Flash`. An entry is a map entry only when the
    // text before the first colon is a Lector language code.
    if (!isValidLanguageCode(code)) {
      defaultVoice = item;
      continue;
    }
    const voice = item.slice(colon + 1).trim();
    if (voice) voices.set(code, voice);
  }
  return { voices, defaultVoice };
}

/** The config from the environment, or null when TTS_URL is not set. */
export function openAiTtsConfigFromEnv(env: Env = process.env): OpenAiTtsConfig | null {
  const baseUrl = (env.TTS_URL ?? '').trim().replace(/\/+$/, '');
  if (!baseUrl) return null;
  const { voices, defaultVoice } = parseTtsVoices(env.TTS_VOICE);
  return {
    // Accept a base URL with or without the /v1 suffix.
    baseUrl: baseUrl.replace(/\/v1$/, ''),
    apiKey: env.TTS_API_KEY || undefined,
    model: env.TTS_MODEL || DEFAULT_MODEL,
    voices,
    defaultVoice,
    format: parseTtsFormat(env.TTS_FORMAT),
    sendLanguage: env.TTS_SEND_LANGUAGE === '1',
    timeoutMs: DEFAULT_TIMEOUT_MS,
  };
}

export function openAiTtsVoiceFor(cfg: OpenAiTtsConfig, language: string): string {
  return cfg.voices.get(language) ?? cfg.defaultVoice;
}

export function clampPlaybackRate(rate: number): number {
  return Math.max(MIN_PLAYBACK_RATE, Math.min(MAX_PLAYBACK_RATE, rate));
}

/** The format that each server and model accepted last, for the automatic mode. */
const acceptedFormats = new Map<string, OpenAiTtsFormat>();

export function resetAcceptedFormats(): void {
  acceptedFormats.clear();
}

export interface OpenAiTtsAudio {
  bytes: Uint8Array;
  contentType: string;
}

async function requestSpeech(
  cfg: OpenAiTtsConfig,
  request: { text: string; language: string; voice: string },
  format: OpenAiTtsFormat,
): Promise<Response> {
  return fetch(`${cfg.baseUrl}/v1/audio/speech`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: cfg.model,
      input: request.text,
      voice: request.voice,
      response_format: format,
      ...(cfg.sendLanguage ? { language: request.language } : {}),
    }),
    signal: AbortSignal.timeout(cfg.timeoutMs),
  });
}

/**
 * Synthesize audio. With no TTS_FORMAT, a `400` for `mp3` causes one more
 * request for `wav`. Throws on a network error, a bad status, or no audio.
 */
export async function synthesizeWithOpenAiTts(
  cfg: OpenAiTtsConfig,
  request: { text: string; language: string; voice: string },
): Promise<OpenAiTtsAudio> {
  // Start with the format that this model accepted before. A model that
  // refuses mp3 then costs one refused request for each process, not for each
  // sentence.
  const modelKey = `${cfg.baseUrl}|${cfg.model}`;
  const known = acceptedFormats.get(modelKey);
  const formats = cfg.format
    ? [cfg.format]
    : known
      ? [known, ...AUTO_FORMATS.filter((format) => format !== known)]
      : AUTO_FORMATS;
  let failure = '';
  for (const format of formats) {
    const response = await requestSpeech(cfg, request, format);
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 500);
      failure = `TTS server returned ${response.status}: ${detail}`;
      // Only a refused request is a reason to try the next format.
      if (response.status === 400) continue;
      break;
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength === 0) throw new Error('TTS server returned no audio');
    acceptedFormats.set(modelKey, format);
    return { bytes, contentType: sniffAudioContentType(bytes) ?? FORMAT_CONTENT_TYPES[format] };
  }
  throw new Error(failure);
}

/** A speech model that the server offers, with its voices when the server lists them. */
export interface SpeechModel {
  id: string;
  name: string;
  voices: string[];
}

export interface SpeechCatalog {
  models: SpeechModel[];
  /** Voices that apply to each model, from `GET /v1/audio/voices`. */
  voices: string[];
}

const CATALOG_TTL_MS = 10 * 60 * 1000;
const CATALOG_TIMEOUT_MS = 10_000;
const MAX_CATALOG_ITEMS = 500;
const catalogCache = new Map<string, { at: number; catalog: SpeechCatalog }>();

export function resetSpeechCatalogCache(): void {
  catalogCache.clear();
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const names = value.map((item) => {
    if (typeof item === 'string') return item;
    if (item && typeof item === 'object') {
      const record = item as Record<string, unknown>;
      const name = record.id ?? record.voice_id ?? record.name;
      return typeof name === 'string' ? name : '';
    }
    return '';
  });
  return [...new Set(names.filter(Boolean))].slice(0, MAX_CATALOG_ITEMS);
}

async function fetchJson(cfg: OpenAiTtsConfig, path: string): Promise<unknown> {
  const response = await fetch(`${cfg.baseUrl}${path}`, {
    headers: cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {},
    signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`${path} returned ${response.status}`);
  return response.json();
}

/**
 * The models and the voices that the speech server offers. Each part is
 * optional: a server with no list gives an empty list, and the Settings page
 * then shows a text field. The result stays in memory for ten minutes.
 *
 * `output_modalities=speech` is an OpenRouter filter. Other servers ignore it.
 * OpenRouter gives `supported_voices` per model. Speaches and Kokoro-FastAPI
 * give one list at `/v1/audio/voices`.
 */
export async function loadSpeechCatalog(
  cfg: OpenAiTtsConfig,
  nowMs: number = Date.now(),
): Promise<SpeechCatalog> {
  const cached = catalogCache.get(cfg.baseUrl);
  if (cached && nowMs - cached.at < CATALOG_TTL_MS) return cached.catalog;

  const [modelsBody, voicesBody] = await Promise.all([
    fetchJson(cfg, '/v1/models?output_modalities=speech').catch(() => null),
    fetchJson(cfg, '/v1/audio/voices').catch(() => null),
  ]);

  const rawModels =
    modelsBody && typeof modelsBody === 'object'
      ? (modelsBody as { data?: unknown }).data
      : undefined;
  const models: SpeechModel[] = [];
  for (const item of Array.isArray(rawModels) ? rawModels.slice(0, MAX_CATALOG_ITEMS) : []) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (typeof record.id !== 'string' || !record.id) continue;
    models.push({
      id: record.id,
      name: typeof record.name === 'string' && record.name ? record.name : record.id,
      voices: stringList(record.supported_voices),
    });
  }
  models.sort((a, b) => a.name.localeCompare(b.name));

  const voices =
    voicesBody && typeof voicesBody === 'object' && !Array.isArray(voicesBody)
      ? stringList(
          (voicesBody as { voices?: unknown; data?: unknown }).voices ??
            (voicesBody as { data?: unknown }).data,
        )
      : stringList(voicesBody);

  const catalog = { models, voices };
  // Do not keep an empty answer: the server can be down for a moment.
  if (models.length > 0 || voices.length > 0) catalogCache.set(cfg.baseUrl, { at: nowMs, catalog });
  return catalog;
}

/** The choice of one account: a model, and a voice per language. */
export interface SpeechChoice {
  model?: string;
  voices?: Record<string, string>;
}

/** Apply the choice of an account on top of the config from the environment. */
export function applySpeechChoice(cfg: OpenAiTtsConfig, choice: SpeechChoice): OpenAiTtsConfig {
  const voices = new Map(cfg.voices);
  for (const [code, voice] of Object.entries(choice.voices ?? {})) {
    if (typeof voice === 'string' && voice) voices.set(code, voice);
  }
  return { ...cfg, model: choice.model || cfg.model, voices };
}
