import '../test-guard';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { db } from '../db';
import { journalCorrectPromptFor } from './journal-correct';
import { explainPromptFor } from '../routes/explain';

const PREVIEW_ENV = 'LECTOR_PREVIEW_GLOSS_LANGUAGES';
const savedPreview = process.env[PREVIEW_ENV];
const USER = 'gloss-consumer-user';

function reset() {
  db.prepare('DELETE FROM settings WHERE userId = ?').run(USER);
  if (savedPreview === undefined) delete process.env[PREVIEW_ENV];
  else process.env[PREVIEW_ENV] = savedPreview;
}

function store(key: string, value: unknown) {
  db.prepare('INSERT OR REPLACE INTO settings (userId, key, value) VALUES (?, ?, ?)').run(
    USER,
    key,
    JSON.stringify(value),
  );
}

describe('journal-correct and explain resolve the gloss language per study language', () => {
  beforeEach(() => {
    reset();
    process.env[PREVIEW_ENV] = 'es';
    store('glossLanguage', 'es');
    store('glossLanguageOverrides', { grc: 'en' });
  });
  afterEach(reset);

  test('journal-correct', () => {
    const german = journalCorrectPromptFor(USER, 'Ich gehe.', 'de');
    expect(german).toContain('The student is a Spanish speaker learning German.');
    expect(german).not.toContain('English');

    const greek = journalCorrectPromptFor(USER, 'λόγος', 'grc');
    expect(greek).toContain('The student is an English speaker');
  });

  test('explain', () => {
    expect(explainPromptFor(USER, 'de', 'Der Hund.', 'El perro.', 'Hund')).toContain(
      'Write your explanation in Spanish.',
    );
    expect(explainPromptFor(USER, 'grc', 'ὁ λόγος', 'the word', 'λόγος')).not.toContain(
      'Write your explanation in',
    );
  });

  test('a default equal to the study language falls back to English', () => {
    expect(journalCorrectPromptFor(USER, 'Hola.', 'es')).toContain('an English speaker');
  });

  test('without the env every consumer gets English', () => {
    delete process.env[PREVIEW_ENV];
    expect(journalCorrectPromptFor(USER, 'Ich gehe.', 'de')).toContain('an English speaker');
    expect(explainPromptFor(USER, 'de', 'Der Hund.', 'The dog.', 'Hund')).not.toContain(
      'Write your explanation in',
    );
  });
});
