// Gloss languages (#583): the language Lector writes meanings, translations and tutor
// explanations in. Shared by the Next client (the Settings block) and the Hono API (the resolver).

import { isValidLanguageCode, LANGUAGES, type LanguageCode } from './registry';

/**
 * English is always a gloss language. The `en` study pack (#585) is hidden and
 * is a separate thing: every check here tests `en` before the registry.
 */
export const DEFAULT_GLOSS_LANGUAGE = 'en' as const;

export type GlossLanguageCode = typeof DEFAULT_GLOSS_LANGUAGE | LanguageCode;

/** `en`, or a registry code. Says nothing about whether the pack can gloss. */
export function isGlossLanguageCode(code: unknown): code is GlossLanguageCode {
  return typeof code === 'string' && (code === DEFAULT_GLOSS_LANGUAGE || isValidLanguageCode(code));
}

/** `en`, or a registry pack with `canGloss`. */
export function canGlossIn(code: unknown): code is GlossLanguageCode {
  if (code === DEFAULT_GLOSS_LANGUAGE) return true;
  return typeof code === 'string' && isValidLanguageCode(code) && LANGUAGES[code].canGloss;
}

/** The gloss languages beside English: every registry pack with `canGloss`, in registry order. */
export function glossLanguagesBesideEnglish(): LanguageCode[] {
  return (Object.keys(LANGUAGES) as LanguageCode[]).filter(
    (code) => code !== DEFAULT_GLOSS_LANGUAGE && LANGUAGES[code].canGloss,
  );
}
