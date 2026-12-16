// Client side of the gloss language (#583). The API resolves the gloss language of each request.
// These helpers only read that answer. The Settings block owns the reads and writes.

import {
  DEFAULT_GLOSS_LANGUAGE,
  LANGUAGES,
  parsePreviewGlossLanguages,
  type GlossLanguageCode,
  type LanguageCode,
} from './languages';

export const GLOSS_LANGUAGE_KEY = 'glossLanguage';
export const GLOSS_LANGUAGE_OVERRIDES_KEY = 'glossLanguageOverrides';

export type GlossFallbackReason = 'not-offered' | 'same-as-study';

export interface OfferedGlossLanguage {
  code: GlossLanguageCode;
  name: string;
  native: string;
}

export interface StudyLanguageGloss {
  language: LanguageCode;
  override: GlossLanguageCode | null;
  requested: GlossLanguageCode | null;
  effective: GlossLanguageCode;
  fallbackReason: GlossFallbackReason | null;
}

/** Shape of `GET /api/settings/gloss-languages`. */
export interface GlossLanguageState {
  offered: OfferedGlossLanguage[];
  default: GlossLanguageCode;
  overrides: GlossLanguageOverrides;
  languages: StudyLanguageGloss[];
}

export type GlossLanguageOverrides = Partial<Record<LanguageCode, GlossLanguageCode>>;

/** The preview list from `/__env.js`. Empty means this deployment offers English only. */
export function previewGlossLanguagesFromEnv(
  env: { PREVIEW_GLOSS_LANGUAGES?: string } | undefined,
): LanguageCode[] {
  return parsePreviewGlossLanguages(env?.PREVIEW_GLOSS_LANGUAGES);
}

export function glossLanguageNative(code: GlossLanguageCode | null | undefined): string {
  if (!code || code === DEFAULT_GLOSS_LANGUAGE) return 'English';
  return LANGUAGES[code].native;
}

/** The short notice for a study language that uses English instead of what the settings ask for. */
export function glossFallbackNotice(gloss: StudyLanguageGloss): string | null {
  if (!gloss.fallbackReason) return null;
  if (gloss.fallbackReason === 'same-as-study') {
    return 'Meanings cannot be in the language that you study. Lector uses English for this language.';
  }
  return `Meanings in ${glossLanguageNative(gloss.requested)} are not ready for this language. Lector uses English until they are.`;
}

/** The overrides map with one study language set to `code`, or removed when `code` is null. */
export function withGlossOverride(
  overrides: GlossLanguageOverrides,
  language: LanguageCode,
  code: GlossLanguageCode | null,
): GlossLanguageOverrides {
  const next: GlossLanguageOverrides = { ...overrides };
  if (code) next[language] = code;
  else delete next[language];
  return next;
}
