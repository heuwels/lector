import { afterEach, describe, expect, it } from 'vitest';
import {
  isLanguageSelectable,
  parsePreviewLanguages,
  PREVIEW_LANGUAGES_ENV,
  previewLanguages,
  selectableLanguages,
} from './availability';
import { canGlossIn, glossLanguagesBesideEnglish, isGlossLanguageCode } from './gloss';
import { getAllLanguages, LANGUAGES } from './registry';

// The availability gate (#585). A hidden pack stays in the registry, so every
// data path keeps it, but no picker offers it unless the deployment previews it.
describe('pack availability', () => {
  afterEach(() => {
    delete process.env[PREVIEW_LANGUAGES_ENV];
  });

  it('no pack is hidden', () => {
    const hidden = getAllLanguages().filter((lang) => lang.availability === 'hidden');
    expect(hidden).toEqual([]);
  });

  it('every pack declares a known availability or none', () => {
    for (const lang of getAllLanguages()) {
      expect([undefined, 'live', 'hidden'], lang.code).toContain(lang.availability);
    }
  });

  it('English is selectable, like every other live pack', () => {
    expect(isLanguageSelectable('en', [])).toBe(true);
    expect(selectableLanguages([])).toContain('en');
  });

  it('the live packs are every registry pack', () => {
    expect(selectableLanguages([])).toEqual(Object.keys(LANGUAGES));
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
    expect(isLanguageSelectable('en')).toBe(true);
    process.env[PREVIEW_LANGUAGES_ENV] = 'en';
    expect(previewLanguages()).toEqual(['en']);
    expect(isLanguageSelectable('en')).toBe(true);
  });
});

// English is also the built-in gloss language (#583). The `en` study pack
// must not change any gloss answer for current users.
describe('the English pack and the gloss language', () => {
  it('the English pack can gloss, like the built-in gloss language', () => {
    expect(LANGUAGES.en.canGloss).toBe(true);
    expect(isGlossLanguageCode('en')).toBe(true);
    expect(canGlossIn('en')).toBe(true);
  });

  it('the list of gloss languages beside English never repeats English', () => {
    expect(glossLanguagesBesideEnglish()).not.toContain('en');
    expect(glossLanguagesBesideEnglish()).toContain('es');
  });
});
