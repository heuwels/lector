import { afterEach, describe, expect, it } from 'vitest';
import {
  isLanguageSelectable,
  parsePreviewLanguages,
  PREVIEW_LANGUAGES_ENV,
  previewLanguages,
  selectableLanguages,
} from './availability';
import { canGlossIn, isGlossLanguageCode, parsePreviewGlossLanguages } from './gloss';
import { getAllLanguages, LANGUAGES } from './registry';

// The availability gate (#585). A hidden pack stays in the registry, so every
// data path keeps it, but no picker offers it unless the deployment previews it.
describe('pack availability', () => {
  afterEach(() => {
    delete process.env[PREVIEW_LANGUAGES_ENV];
  });

  it('English is the only hidden pack', () => {
    const hidden = getAllLanguages().filter((lang) => lang.availability === 'hidden');
    expect(hidden.map((lang) => lang.code)).toEqual(['en']);
  });

  it('every pack declares a known availability or none', () => {
    for (const lang of getAllLanguages()) {
      expect([undefined, 'live', 'hidden'], lang.code).toContain(lang.availability);
    }
  });

  it('a hidden pack is not selectable by default', () => {
    expect(isLanguageSelectable('en', [])).toBe(false);
    expect(selectableLanguages([])).not.toContain('en');
  });

  it('a hidden pack is selectable when the preview list names it', () => {
    expect(isLanguageSelectable('en', ['en'])).toBe(true);
    expect(selectableLanguages(['en'])).toContain('en');
  });

  it('the live packs are unchanged', () => {
    const live = Object.keys(LANGUAGES).filter((code) => code !== 'en');
    expect(selectableLanguages([])).toEqual(live);
    expect(selectableLanguages(['en'])).toEqual(Object.keys(LANGUAGES));
  });

  it('unknown codes and non-strings are never selectable', () => {
    expect(isLanguageSelectable('xx', ['xx'])).toBe(false);
    expect(isLanguageSelectable(7, [])).toBe(false);
    expect(isLanguageSelectable(null, [])).toBe(false);
  });

  it('parses a comma-separated list and drops unknown codes and repeats', () => {
    expect(parsePreviewLanguages(' en , xx,,en,de ')).toEqual(['en', 'de']);
    expect(parsePreviewLanguages('')).toEqual([]);
    expect(parsePreviewLanguages(undefined)).toEqual([]);
  });

  it('reads the preview list from the env when no list is passed', () => {
    expect(isLanguageSelectable('en')).toBe(false);
    process.env[PREVIEW_LANGUAGES_ENV] = 'en';
    expect(previewLanguages()).toEqual(['en']);
    expect(isLanguageSelectable('en')).toBe(true);
  });
});

// English is also the built-in gloss language (#583). The hidden `en` study
// pack must not change any gloss answer for current users.
describe('the hidden English pack and the gloss language', () => {
  it('the English pack can gloss, like the built-in gloss language', () => {
    expect(LANGUAGES.en.canGloss).toBe(true);
    expect(isGlossLanguageCode('en')).toBe(true);
    expect(canGlossIn('en')).toBe(true);
  });

  it('the gloss preview list never repeats English', () => {
    expect(parsePreviewGlossLanguages('en,es,EN')).toEqual(['es']);
  });

  it('the gloss preview does not make the English pack selectable', () => {
    process.env.LECTOR_PREVIEW_GLOSS_LANGUAGES = 'en,es';
    try {
      expect(isLanguageSelectable('en')).toBe(false);
    } finally {
      delete process.env.LECTOR_PREVIEW_GLOSS_LANGUAGES;
    }
  });
});
