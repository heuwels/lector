/**
 * Single source of truth for the settings-table key policy (#233).
 *
 * SENSITIVE_KEYS are credentials: the settings GET routes mask them as `true`,
 * and the learning-data takeout (`GET /api/data`) omits them entirely. The
 * REDACTION_SENTINEL remains part of restore compatibility for older backups
 * that represented a secret setting without carrying its live value.
 *
 * KNOWN_SETTING_KEYS is every key the app actually writes (settings UI, setup,
 * CLI, boot migrations in db.ts). Settings writes reject anything else — an
 * arbitrary key/value store whose values feed fetch targets and Bearer headers
 * is a footgun otherwise.
 *
 * URL_SETTING_KEYS must parse as http(s): their values become request targets
 * that receive stored credentials (llm/index.ts sends openaiApiKey as a
 * `Authorization: Bearer` header to openaiUrl), so a poisoned URL exfiltrates
 * the key on the next LLM call.
 */
import { isValidLanguageCode, LANGUAGES } from './languages';
import {
  GLOSS_LANGUAGE_KEY,
  GLOSS_LANGUAGE_OVERRIDES_KEY,
  glossLanguageShapeError,
  glossOverridesShapeError,
  glossSettingPolicyError,
} from './gloss-language';

const LONGEST_GLOSS_CODE = ['en', ...Object.keys(LANGUAGES)].reduce((a, b) =>
  b.length > a.length ? b : a,
);

export const SENSITIVE_KEYS = new Set([
  'anthropicApiKey',
  'claudeOauthToken',
  'lmstudioApiKey',
  'openaiApiKey',
]);

export const REDACTION_SENTINEL = '__REDACTED__';
/** A model id or a voice name for the OpenAI-compatible speech server (#663). */
const TTS_MODEL_MAX_BYTES = 160;
const TTS_VOICE_MAX_BYTES = 120;
export const MAX_SETTING_VALUE_BYTES = 64 * 1024;

/**
 * Per-key value ceilings for keys whose shape bounds them far below
 * MAX_SETTING_VALUE_BYTES. The free-tier restore witness
 * (lib/free-takeout-budget.ts) charges the envelope one ceiling per known key,
 * so a key that can only ever hold a few bytes must say so.
 */
const SETTING_VALUE_BYTE_LIMITS: Record<string, number> = {
  // A list of registry codes with no repeats, so the whole registry is the most
  // it can hold.
  enabledLanguages: Buffer.byteLength(JSON.stringify(Object.keys(LANGUAGES)), 'utf8'),
  glossLanguage: 16,
  lastSeenRelease: 32,
  ttsModel: TTS_MODEL_MAX_BYTES,
  // One entry per registry code, each mapped to a voice name.
  ttsVoices: Object.keys(LANGUAGES).length * (TTS_VOICE_MAX_BYTES + 16),
  // One entry per registry code, each mapped to the longest gloss code.
  glossLanguageOverrides: Buffer.byteLength(
    JSON.stringify(Object.fromEntries(Object.keys(LANGUAGES).map((c) => [c, LONGEST_GLOSS_CODE]))),
    'utf8',
  ),
};

export function settingValueByteLimit(key: string): number {
  return SETTING_VALUE_BYTE_LIMITS[key] ?? MAX_SETTING_VALUE_BYTES;
}

export const URL_SETTING_KEYS = new Set(['openaiUrl', 'ankiConnectUrl', 'apfelUrl', 'lmstudioUrl']);

export const KNOWN_SETTING_KEYS = new Set([
  // Core
  'targetLanguage',
  'enabledLanguages',
  'glossLanguage',
  'glossLanguageOverrides',
  'timezone',
  // The last release whose notes the learner saw, e.g. "3.18.0". The "What's
  // new" notice compares it with the version of the bundle.
  'lastSeenRelease',
  // LLM provider config (Settings → AI, setup)
  'llmProvider',
  'openaiPreset',
  'openaiUrl',
  'openaiModel',
  'openaiApiKey',
  'anthropicApiKey',
  'claudeOauthToken',
  'anthropicAuthMode',
  // The model and the voices for the OpenAI-compatible speech server (#663).
  'ttsModel',
  'ttsVoices',
  // Anki
  'ankiConnectUrl',
  // Anki transport (#241): 'ankiconnect' (browser→localhost, the selfhost
  // default) or 'addon' (server-side queue + Lector Sync addon — forced in
  // cloud, opt-in for self-hosters whose Lector is HTTPS/remote).
  'ankiTransport',
  // Legacy provider keys — no longer written by the UI, but db.ts boot
  // migrations still read them and older DBs/CLI flows may round-trip them.
  'ollamaModel',
  'apfelUrl',
  'apfelModel',
  'lmstudioUrl',
  'lmstudioModel',
  'lmstudioApiKey',
]);

/**
 * Validate one settings write. Returns an error message, or null when the
 * write is acceptable. An empty string is allowed for URL keys — it means
 * "unset the endpoint" (the settings UI writes '' to clear a field).
 */
const ANKI_TRANSPORTS = new Set(['ankiconnect', 'addon']);

function settingShapeError(key: string, value: unknown): string | null {
  if (key === GLOSS_LANGUAGE_KEY) return glossLanguageShapeError(value);
  if (key === GLOSS_LANGUAGE_OVERRIDES_KEY) return glossOverridesShapeError(value);
  return null;
}

/**
 * True when a well-formed gloss setting fails only on what this deployment allows.
 * A restore skips such a row instead of rejecting the whole backup.
 */
export function isGlossPolicyRejection(key: string, value: unknown): boolean {
  if (key !== GLOSS_LANGUAGE_KEY && key !== GLOSS_LANGUAGE_OVERRIDES_KEY) return false;
  return settingShapeError(key, value) === null && glossSettingPolicyError(key, value) !== null;
}

export function validateSettingWrite(key: string, value: unknown): string | null {
  if (!KNOWN_SETTING_KEYS.has(key)) return `Unknown setting key: ${key}`;
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return `${key} must be JSON-serializable`;
  }
  if (serialized === undefined) return `${key} must be JSON-serializable`;
  const byteLimit = settingValueByteLimit(key);
  if (Buffer.byteLength(serialized, 'utf8') > byteLimit) {
    return `${key} exceeds the ${byteLimit}-byte setting limit`;
  }
  if (key === 'targetLanguage' && (typeof value !== 'string' || !isValidLanguageCode(value))) {
    return 'targetLanguage must be a supported language';
  }
  const glossShapeError = settingShapeError(key, value);
  if (glossShapeError) return glossShapeError;
  const glossPolicyError = glossSettingPolicyError(key, value);
  if (glossPolicyError) return glossPolicyError;
  if (key === 'enabledLanguages') {
    if (!Array.isArray(value)) return 'enabledLanguages must be an array of language codes';
    if (value.length === 0) return 'enabledLanguages must list at least one language';
    if (value.some((code) => typeof code !== 'string' || !isValidLanguageCode(code))) {
      return 'enabledLanguages must list supported languages only';
    }
    // No repeats: the byte ceiling above is the registry, and a repeated code
    // would let the value grow past it.
    if (new Set(value).size !== value.length) {
      return 'enabledLanguages must not repeat a language';
    }
  }
  if (key === 'ttsModel' && value !== '' && value !== null) {
    if (typeof value !== 'string') return 'ttsModel must be a string';
    if (Buffer.byteLength(value, 'utf8') > TTS_MODEL_MAX_BYTES - 2) return 'ttsModel is too long';
  }
  if (key === 'ttsVoices' && value !== null) {
    if (typeof value !== 'object' || Array.isArray(value)) {
      return 'ttsVoices must be an object of language code to voice name';
    }
    for (const [code, voice] of Object.entries(value as Record<string, unknown>)) {
      if (!isValidLanguageCode(code)) return 'ttsVoices must use supported language codes';
      if (typeof voice !== 'string' || voice === '') return 'ttsVoices values must be voice names';
      if (Buffer.byteLength(voice, 'utf8') > TTS_VOICE_MAX_BYTES) {
        return 'ttsVoices has a voice name that is too long';
      }
    }
  }
  if (key === 'lastSeenRelease' && value !== null) {
    if (typeof value !== 'string' || !/^\d+\.\d+\.\d+$/.test(value)) {
      return 'lastSeenRelease must be a version such as 3.18.0';
    }
  }
  if (key === 'ankiTransport' && value !== '' && value !== null) {
    if (typeof value !== 'string' || !ANKI_TRANSPORTS.has(value)) {
      return "ankiTransport must be 'ankiconnect' or 'addon'";
    }
  }
  if (URL_SETTING_KEYS.has(key) && value !== '' && value !== null) {
    if (typeof value !== 'string') return `${key} must be a string URL`;
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      return `${key} must be a valid http(s) URL`;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return `${key} must be a valid http(s) URL`;
    }
  }
  return null;
}
