// Gloss languages (#583): the language Lector writes meanings, translations and tutor
// explanations in. Shared by the Next client (the Settings gate) and the Hono API (the resolver).

import { isValidLanguageCode, LANGUAGES, type LanguageCode } from './registry';

/**
 * English is always a gloss language. The `en` study pack (#585) is hidden and
 * needs no gloss preview: every check here tests `en` before the registry.
 */
export const DEFAULT_GLOSS_LANGUAGE = 'en' as const;

export type GlossLanguageCode = typeof DEFAULT_GLOSS_LANGUAGE | LanguageCode;

/** `en`, or a registry code. Says nothing about whether a deployment offers it. */
export function isGlossLanguageCode(code: unknown): code is GlossLanguageCode {
  return typeof code === 'string' && (code === DEFAULT_GLOSS_LANGUAGE || isValidLanguageCode(code));
}

/** `en`, or a registry pack with `canGloss`. */
export function canGlossIn(code: unknown): code is GlossLanguageCode {
  if (code === DEFAULT_GLOSS_LANGUAGE) return true;
  return typeof code === 'string' && isValidLanguageCode(code) && LANGUAGES[code].canGloss;
}

/**
 * The non-English gloss languages in a `LECTOR_PREVIEW_GLOSS_LANGUAGES` value: in list order,
 * trimmed, lower case, without repeats, `en`, unknown codes or packs that cannot gloss.
 */
export function parsePreviewGlossLanguages(raw: string | null | undefined): LanguageCode[] {
  if (!raw) return [];
  const codes: LanguageCode[] = [];
  for (const part of raw.split(',')) {
    const code = part.trim().toLowerCase();
    if (code === DEFAULT_GLOSS_LANGUAGE || !canGlossIn(code)) continue;
    if (!codes.includes(code as LanguageCode)) codes.push(code as LanguageCode);
  }
  return codes;
}
