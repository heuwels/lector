import { describe, it, expect } from 'vitest';
import {
  availableLanguages,
  normalizeEnabledLanguages,
  withLanguageDisabled,
  withLanguageEnabled,
} from './enabled';
import { LANGUAGES } from './registry';

// The live packs: every registry pack that does not declare 'hidden' (#585).
const LIVE = Object.values(LANGUAGES)
  .filter((lang) => lang.availability !== 'hidden')
  .map((lang) => lang.code);

// The opted-in language list (#442). One normalizer serves the picker, the
// settings page and the API, so order and membership cannot drift between them.
describe('normalizeEnabledLanguages', () => {
  it('drops unknown codes and non-strings', () => {
    expect(normalizeEnabledLanguages(['de', 'xx', 7, null, 'af'])).toEqual(['af', 'de']);
  });

  it('removes duplicates', () => {
    expect(normalizeEnabledLanguages(['de', 'de', 'de'])).toEqual(['de']);
  });

  it('returns registry order, not the caller order', () => {
    const codes = Object.keys(LANGUAGES);
    const reversed = [...codes].reverse();
    expect(normalizeEnabledLanguages(reversed)).toEqual(codes);
  });

  it('returns an empty list for an empty input', () => {
    expect(normalizeEnabledLanguages([])).toEqual([]);
  });
});

describe('withLanguageEnabled', () => {
  it('adds a language in registry order', () => {
    expect(withLanguageEnabled(['de'], 'af')).toEqual(['af', 'de']);
  });

  it('adding a listed language changes nothing', () => {
    expect(withLanguageEnabled(['af', 'de'], 'de')).toEqual(['af', 'de']);
  });
});

describe('withLanguageDisabled', () => {
  it('removes the language', () => {
    expect(withLanguageDisabled(['af', 'de'], 'de')).toEqual(['af']);
  });

  it('removing an unlisted language changes nothing', () => {
    expect(withLanguageDisabled(['af'], 'de')).toEqual(['af']);
  });

  it('can empty the list', () => {
    expect(withLanguageDisabled(['af'], 'af')).toEqual([]);
  });
});

describe('availableLanguages', () => {
  it('returns every live registry language that is not listed', () => {
    const available = availableLanguages(['af'], []);
    expect(available).not.toContain('af');
    expect(available).toHaveLength(LIVE.length - 1);
    expect(available).toEqual(LIVE.filter((code) => code !== 'af'));
  });

  it('returns nothing when every language is listed', () => {
    expect(availableLanguages(Object.keys(LANGUAGES), [])).toEqual([]);
  });

  it('ignores unknown stored codes', () => {
    expect(availableLanguages(['xx'], [])).toEqual(LIVE);
  });

  it('never offers a hidden pack', () => {
    expect(availableLanguages([], [])).not.toContain('en');
  });

  it('offers a hidden pack that the preview list names', () => {
    expect(availableLanguages([], ['en'])).toContain('en');
  });
});

// An account can hold a hidden pack: the API accepts it, and a preview
// deployment can end. The app must keep working in it, with no fallback.
describe('an account that already uses a hidden pack', () => {
  it('keeps the hidden pack in the opted-in list', () => {
    expect(normalizeEnabledLanguages(['af', 'en'])).toEqual(['af', 'en']);
  });

  it('does not offer the hidden pack again under add', () => {
    expect(availableLanguages(['af', 'en'], [])).not.toContain('en');
  });

  it('removes the hidden pack like any other pack', () => {
    expect(withLanguageDisabled(['af', 'en'], 'en')).toEqual(['af']);
  });
});
