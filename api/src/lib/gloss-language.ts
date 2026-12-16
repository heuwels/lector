import type { Database } from 'bun:sqlite';
import { db } from '../db';
import {
  canGlossIn,
  DEFAULT_GLOSS_LANGUAGE,
  isGlossLanguageCode,
  isValidLanguageCode,
  LANGUAGES,
  parsePreviewGlossLanguages,
  type GlossLanguageCode,
  type LanguageCode,
} from './languages';

export { canGlossIn, DEFAULT_GLOSS_LANGUAGE, isGlossLanguageCode, type GlossLanguageCode };

/** Settings key of the account default. */
export const GLOSS_LANGUAGE_KEY = 'glossLanguage';
/** Settings key of the per-study-language map, `{ [studyLanguage]: glossLanguage }`. */
export const GLOSS_LANGUAGE_OVERRIDES_KEY = 'glossLanguageOverrides';

/**
 * Comma-separated gloss languages a deployment offers beside English. Unset means English only.
 * The gloss caches have no gloss language in their key yet, so this stays off by default.
 */
export const PREVIEW_GLOSS_LANGUAGES_ENV = 'LECTOR_PREVIEW_GLOSS_LANGUAGES';

/**
 * Why a request uses English instead of the gloss language the settings ask for.
 * `not-offered`: this deployment does not offer it, or the code is unknown.
 * `same-as-study`: it is the study language itself.
 */
export type GlossFallbackReason = 'not-offered' | 'same-as-study';

export interface GlossLanguageInfo {
  readonly code: GlossLanguageCode;
  /** English name from the registry. Only this name may reach a prompt. */
  readonly name: string;
  readonly native: string;
  readonly tatoebaCode: string;
}

export interface ResolvedGlossLanguage extends GlossLanguageInfo {
  /** The gloss language the settings ask for, or null when the stored value is not a known code. */
  readonly requested: GlossLanguageCode | null;
  readonly source: 'override' | 'default' | 'builtin';
  readonly fallbackReason: GlossFallbackReason | null;
}

export type GlossLanguageOverrides = Partial<Record<LanguageCode, GlossLanguageCode>>;

const ENGLISH_GLOSS_INFO: GlossLanguageInfo = {
  code: DEFAULT_GLOSS_LANGUAGE,
  name: 'English',
  native: 'English',
  tatoebaCode: 'eng',
};

/** The non-English gloss languages this deployment offers. Read at call time. */
export function previewGlossLanguages(
  raw: string | undefined = process.env[PREVIEW_GLOSS_LANGUAGES_ENV],
): LanguageCode[] {
  return parsePreviewGlossLanguages(raw);
}

/** English first, then the preview list. */
export function offeredGlossLanguages(
  raw: string | undefined = process.env[PREVIEW_GLOSS_LANGUAGES_ENV],
): GlossLanguageCode[] {
  return [DEFAULT_GLOSS_LANGUAGE, ...previewGlossLanguages(raw)];
}

export function isOfferedGlossLanguage(code: unknown): code is GlossLanguageCode {
  return code === DEFAULT_GLOSS_LANGUAGE || previewGlossLanguages().includes(code as LanguageCode);
}

export function getGlossLanguageInfo(code: GlossLanguageCode): GlossLanguageInfo {
  if (code === DEFAULT_GLOSS_LANGUAGE) return ENGLISH_GLOSS_INFO;
  const pack = LANGUAGES[code];
  return { code, name: pack.name, native: pack.native, tatoebaCode: pack.tatoebaCode };
}

export function glossLanguageArticle(langName: string): 'a' | 'an' {
  return /^[aeiou]/i.test(langName) ? 'an' : 'a';
}

/** Null when `code` can gloss `studyLanguage` on this deployment. English always can. */
export function glossFallbackReason(
  code: unknown,
  studyLanguage: LanguageCode,
): GlossFallbackReason | null {
  if (code === DEFAULT_GLOSS_LANGUAGE) return null;
  if (!isOfferedGlossLanguage(code)) return 'not-offered';
  if (code === studyLanguage) return 'same-as-study';
  return null;
}

function readSetting(userId: string, key: string, database: Database): unknown {
  const row = database
    .prepare('SELECT value FROM settings WHERE userId = ? AND key = ?')
    .get(userId, key) as { value: string } | undefined;
  if (!row) return undefined;
  try {
    return JSON.parse(row.value);
  } catch {
    return row.value;
  }
}

/** The stored account default, as stored. Undefined when the account has none. */
export function readGlossLanguageDefault(userId: string, database: Database = db): unknown {
  return readSetting(userId, GLOSS_LANGUAGE_KEY, database);
}

/** The stored overrides, keyed by study language. Entries that are not known codes are dropped. */
export function readGlossLanguageOverrides(
  userId: string,
  database: Database = db,
): GlossLanguageOverrides {
  const stored = readSetting(userId, GLOSS_LANGUAGE_OVERRIDES_KEY, database);
  const overrides: GlossLanguageOverrides = {};
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return overrides;
  for (const [study, gloss] of Object.entries(stored as Record<string, unknown>)) {
    if (isValidLanguageCode(study) && isGlossLanguageCode(gloss)) overrides[study] = gloss;
  }
  return overrides;
}

/**
 * The gloss language for one request about `studyLanguage`. Every gloss consumer calls this.
 * Order: the override for the study language, then the account default, then English.
 * A result this deployment cannot use for the study language becomes English with a reason.
 */
export function resolveGlossLanguage(
  userId: string,
  studyLanguage: LanguageCode,
  database: Database = db,
): ResolvedGlossLanguage {
  const override = readGlossLanguageOverrides(userId, database)[studyLanguage];
  const storedDefault = readGlossLanguageDefault(userId, database);

  let source: ResolvedGlossLanguage['source'] = 'builtin';
  let wanted: unknown = DEFAULT_GLOSS_LANGUAGE;
  if (override !== undefined) {
    source = 'override';
    wanted = override;
  } else if (storedDefault !== undefined && storedDefault !== null && storedDefault !== '') {
    source = 'default';
    wanted = storedDefault;
  }

  const requested = isGlossLanguageCode(wanted) ? wanted : null;
  const fallbackReason = glossFallbackReason(wanted, studyLanguage);
  const info =
    fallbackReason || requested === null ? ENGLISH_GLOSS_INFO : getGlossLanguageInfo(requested);
  return { ...info, requested, source, fallbackReason };
}

/**
 * The gloss caches key on (user, word, study language) and hold English rows.
 * A request in another gloss language must neither read nor write them.
 */
export function glossCachesUsable(resolved: Pick<ResolvedGlossLanguage, 'code'>): boolean {
  return resolved.code === DEFAULT_GLOSS_LANGUAGE;
}

/** Shape check for a `glossLanguage` write. Policy is `glossSettingPolicyError`. */
export function glossLanguageShapeError(value: unknown): string | null {
  if (!isGlossLanguageCode(value)) return 'glossLanguage must be a supported language';
  return null;
}

/** Shape check for a `glossLanguageOverrides` write. Policy is `glossSettingPolicyError`. */
export function glossOverridesShapeError(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return 'glossLanguageOverrides must map study languages to gloss languages';
  }
  for (const [study, gloss] of Object.entries(value as Record<string, unknown>)) {
    if (!isValidLanguageCode(study)) {
      return 'glossLanguageOverrides must list supported study languages only';
    }
    if (!isGlossLanguageCode(gloss)) {
      return 'glossLanguageOverrides must map to supported gloss languages only';
    }
  }
  return null;
}

/**
 * What this deployment allows, on top of the shape. Applies to every write path.
 * The account default may equal a study language: that language then resolves to English.
 */
export function glossSettingPolicyError(key: string, value: unknown): string | null {
  if (key === GLOSS_LANGUAGE_KEY) {
    if (!canGlossIn(value)) return `Lector cannot write meanings in ${String(value)}`;
    if (!isOfferedGlossLanguage(value)) {
      return `This server does not offer meanings in ${String(value)}`;
    }
    return null;
  }
  if (key === GLOSS_LANGUAGE_OVERRIDES_KEY) {
    for (const [study, gloss] of Object.entries(value as Record<string, unknown>)) {
      if (!canGlossIn(gloss)) return `Lector cannot write meanings in ${String(gloss)}`;
      if (!isOfferedGlossLanguage(gloss)) {
        return `This server does not offer meanings in ${String(gloss)}`;
      }
      if (gloss === study) return `Meanings for ${study} cannot be in ${study} itself`;
    }
  }
  return null;
}
