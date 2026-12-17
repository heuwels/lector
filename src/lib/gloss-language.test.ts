import { describe, expect, it } from 'vitest';
import {
  glossFallbackNotice,
  glossLanguageNative,
  previewGlossLanguagesFromEnv,
  withGlossOverride,
  type StudyLanguageGloss,
} from './gloss-language';
import { LANGUAGES } from './languages';

function entry(partial: Partial<StudyLanguageGloss>): StudyLanguageGloss {
  return {
    language: 'de',
    override: null,
    requested: 'en',
    effective: 'en',
    fallbackReason: null,
    ...partial,
  };
}

describe('previewGlossLanguagesFromEnv', () => {
  it('is empty with no env, an empty value, or only English', () => {
    expect(previewGlossLanguagesFromEnv(undefined)).toEqual([]);
    expect(previewGlossLanguagesFromEnv({})).toEqual([]);
    expect(previewGlossLanguagesFromEnv({ PREVIEW_GLOSS_LANGUAGES: '' })).toEqual([]);
    expect(previewGlossLanguagesFromEnv({ PREVIEW_GLOSS_LANGUAGES: 'en' })).toEqual([]);
  });

  it('keeps known packs that can gloss, in order, once', () => {
    expect(
      previewGlossLanguagesFromEnv({ PREVIEW_GLOSS_LANGUAGES: ' es,FR, grc ,xx,es,eo' }),
    ).toEqual(['es', 'fr']);
  });
});

describe('glossFallbackNotice', () => {
  it('says nothing when the request uses what the settings ask for', () => {
    expect(glossFallbackNotice(entry({ requested: 'es', effective: 'es' }))).toBeNull();
  });

  it('names the language that is not ready', () => {
    expect(glossFallbackNotice(entry({ requested: 'es', fallbackReason: 'not-offered' }))).toBe(
      `Meanings in ${LANGUAGES.es.native} are not ready for this language. Lector uses English until they are.`,
    );
  });

  it('explains the study-language rule', () => {
    expect(
      glossFallbackNotice(
        entry({ language: 'es', requested: 'es', fallbackReason: 'same-as-study' }),
      ),
    ).toContain('cannot be in the language that you study');
  });
});

describe('withGlossOverride', () => {
  it('sets, replaces and removes one language and keeps the others', () => {
    expect(withGlossOverride({}, 'de', 'es')).toEqual({ de: 'es' });
    expect(withGlossOverride({ de: 'es', grc: 'en' }, 'de', 'fr')).toEqual({ de: 'fr', grc: 'en' });
    expect(withGlossOverride({ de: 'es', grc: 'en' }, 'de', null)).toEqual({ grc: 'en' });
  });

  it('does not change the map it gets', () => {
    const before = { de: 'es' } as const;
    withGlossOverride(before, 'de', null);
    expect(before).toEqual({ de: 'es' });
  });
});

describe('glossLanguageNative', () => {
  it('reads English for en or nothing, else the pack endonym', () => {
    expect(glossLanguageNative('en')).toBe('English');
    expect(glossLanguageNative(null)).toBe('English');
    expect(glossLanguageNative('fr')).toBe(LANGUAGES.fr.native);
  });
});
