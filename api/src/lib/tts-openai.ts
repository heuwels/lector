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
 *   TTS_SEND_LANGUAGE  `1` adds a `language` field to the request. Some
 *                      multilingual servers need it. OpenAI does not accept it.
 */

import { isValidLanguageCode } from './languages';

const DEFAULT_MODEL = 'tts-1';
const DEFAULT_VOICE = 'alloy';
// A word or a sentence is a short job. A local model can load from cold on
// the first request, so the limit is generous.
const DEFAULT_TIMEOUT_MS = 60_000;
// The OpenAI speech API accepts a speed from 0.25 to 4.0.
const MIN_SPEED = 0.25;
const MAX_SPEED = 4.0;

export interface OpenAiTtsConfig {
  baseUrl: string;
  apiKey?: string;
  model: string;
  /** Voice per language code, from the `code:voice` entries of TTS_VOICE. */
  voices: ReadonlyMap<string, string>;
  /** The voice for a language with no entry in `voices`. */
  defaultVoice: string;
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
    sendLanguage: env.TTS_SEND_LANGUAGE === '1',
    timeoutMs: DEFAULT_TIMEOUT_MS,
  };
}

export function openAiTtsVoiceFor(cfg: OpenAiTtsConfig, language: string): string {
  return cfg.voices.get(language) ?? cfg.defaultVoice;
}

export function clampOpenAiTtsSpeed(rate: number): number {
  return Math.max(MIN_SPEED, Math.min(MAX_SPEED, rate));
}

/** Synthesize MP3 bytes. Throws on a network error, a bad status, or no audio. */
export async function synthesizeWithOpenAiTts(
  cfg: OpenAiTtsConfig,
  request: { text: string; language: string; voice: string; speed: number },
): Promise<Uint8Array> {
  const response = await fetch(`${cfg.baseUrl}/v1/audio/speech`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: cfg.model,
      input: request.text,
      voice: request.voice,
      speed: request.speed,
      response_format: 'mp3',
      ...(cfg.sendLanguage ? { language: request.language } : {}),
    }),
    signal: AbortSignal.timeout(cfg.timeoutMs),
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 500);
    throw new Error(`TTS server returned ${response.status}: ${detail}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength === 0) throw new Error('TTS server returned no audio');
  return bytes;
}
