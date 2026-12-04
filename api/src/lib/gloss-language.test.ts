import '../test-guard';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { db } from '../db';
import {
  DEFAULT_GLOSS_LANGUAGE,
  getActiveGlossLanguageCode,
  getActiveGlossLanguageInfo,
  getGlossLanguageInfo,
  glossLanguageArticle,
  isValidGlossLanguageCode,
  resolveGlossLanguage,
} from './gloss-language';

function clear() {
  db.prepare("DELETE FROM settings WHERE key = 'glossLanguage'").run();
}

describe('glossLanguage resolution', () => {
  beforeEach(clear);
  afterEach(clear);

  test('defaults to en when unset', () => {
    expect(getActiveGlossLanguageCode('local')).toBe(DEFAULT_GLOSS_LANGUAGE);
    expect(getActiveGlossLanguageInfo('local')).toEqual({
      code: 'en',
      name: 'English',
      tatoebaCode: 'eng',
    });
  });

  test('reads stored JSON-encoded or raw glossLanguage per user', () => {
    db.prepare('INSERT INTO settings (userId, key, value) VALUES (?, ?, ?)').run(
      'alice',
      'glossLanguage',
      JSON.stringify('es'),
    );
    db.prepare('INSERT INTO settings (userId, key, value) VALUES (?, ?, ?)').run(
      'bob',
      'glossLanguage',
      'fr',
    );

    expect(getActiveGlossLanguageInfo('alice')).toEqual({
      code: 'es',
      name: 'Spanish',
      tatoebaCode: 'spa',
    });
    expect(getActiveGlossLanguageInfo('bob')).toEqual({
      code: 'fr',
      name: 'French',
      tatoebaCode: 'fra',
    });
    expect(getActiveGlossLanguageCode('charlie')).toBe('en');
  });

  test('falls back to en when stored value is unknown', () => {
    db.prepare('INSERT INTO settings (userId, key, value) VALUES (?, ?, ?)').run(
      'local',
      'glossLanguage',
      JSON.stringify('xx'),
    );
    expect(getActiveGlossLanguageCode('local')).toBe('en');
  });

  test('validates en and registry language codes', () => {
    expect(isValidGlossLanguageCode('en')).toBe(true);
    expect(isValidGlossLanguageCode('es')).toBe(true);
    expect(isValidGlossLanguageCode('fr')).toBe(true);
    expect(isValidGlossLanguageCode('xx')).toBe(false);
    expect(getGlossLanguageInfo('es')).toEqual({
      code: 'es',
      name: 'Spanish',
      tatoebaCode: 'spa',
    });
  });

  test('resolveGlossLanguage prefers a valid request override over the stored setting', () => {
    db.prepare('INSERT INTO settings (userId, key, value) VALUES (?, ?, ?)').run(
      'local',
      'glossLanguage',
      JSON.stringify('es'),
    );
    expect(resolveGlossLanguage('fr', 'local')).toBe('fr');
    expect(resolveGlossLanguage('xx', 'local')).toBe('es');
    expect(resolveGlossLanguage(undefined, 'local')).toBe('es');
  });

  test('picks indefinite article for language names', () => {
    expect(glossLanguageArticle('English')).toBe('an');
    expect(glossLanguageArticle('Italian')).toBe('an');
    expect(glossLanguageArticle('Spanish')).toBe('a');
    expect(glossLanguageArticle('French')).toBe('a');
  });
});
