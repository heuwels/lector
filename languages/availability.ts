// Which packs the interface offers for selection (#585). Every picker in src/
// asks this one module: the setup page and the add-a-language choices.
//
// A pack is selectable when its manifest is 'live' (the default), or when the
// deployment lists its code in LECTOR_PREVIEW_LANGUAGES. The gate is for the
// interface only. A hidden pack stays a full registry pack, and the API
// accepts it like any other code. An account that already uses a hidden pack
// keeps it as its active language and in its opted-in list. Only the offers to
// pick a new language leave a hidden pack out.
//
// The override is browser runtime config. docker-entrypoint.sh writes it into
// /__env.js as PREVIEW_LANGUAGES, and the browser reads window.__ENV__. Next SSR reads the same var
// from process.env, which the container gives both processes.

import { isValidLanguageCode, LANGUAGES, type LanguageCode } from './registry';

/** The env var that makes hidden packs selectable on one deployment. */
export const PREVIEW_LANGUAGES_ENV = 'LECTOR_PREVIEW_LANGUAGES';

/** The `window.__ENV__` key that carries it, named like PREVIEW_GLOSS_LANGUAGES. */
export const PREVIEW_LANGUAGES_BROWSER_KEY = 'PREVIEW_LANGUAGES';

/**
 * Parse a comma-separated list of codes. Unknown codes, blanks and repeats are
 * dropped, so a typo in the env var never breaks boot.
 */
export function parsePreviewLanguages(raw: unknown): LanguageCode[] {
  if (typeof raw !== 'string') return [];
  const codes = raw
    .split(',')
    .map((code) => code.trim())
    .filter(isValidLanguageCode);
  return [...new Set(codes)];
}

type RuntimeGlobals = {
  window?: unknown;
  __ENV__?: Record<string, string | undefined>;
  process?: { env?: Record<string, string | undefined> };
};

/**
 * The preview list of this runtime: window.__ENV__.PREVIEW_LANGUAGES in the
 * browser, process.env.LECTOR_PREVIEW_LANGUAGES on the server (Next SSR and
 * the unit tests). Read on every call,
 * because /__env.js can load after this module evaluates.
 */
export function previewLanguages(): LanguageCode[] {
  const globals = globalThis as RuntimeGlobals;
  const raw =
    'window' in globalThis
      ? globals.__ENV__?.[PREVIEW_LANGUAGES_BROWSER_KEY]
      : globals.process?.env?.[PREVIEW_LANGUAGES_ENV];
  return parsePreviewLanguages(raw);
}

/**
 * True when a user can select `code`: it is a registry pack, and it is live or
 * on the preview list. Pass `preview` to test without the env.
 */
export function isLanguageSelectable(
  code: unknown,
  preview: readonly string[] = previewLanguages(),
): code is LanguageCode {
  if (typeof code !== 'string' || !isValidLanguageCode(code)) return false;
  return (LANGUAGES[code].availability ?? 'live') === 'live' || preview.includes(code);
}

/** Every selectable pack, in registry order. */
export function selectableLanguages(
  preview: readonly string[] = previewLanguages(),
): LanguageCode[] {
  return (Object.keys(LANGUAGES) as LanguageCode[]).filter((code) =>
    isLanguageSelectable(code, preview),
  );
}
