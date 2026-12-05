import { describe, expect, test } from 'bun:test';
import { buildJournalCorrectPrompt } from './journal-correct';

describe('buildJournalCorrectPrompt', () => {
  test('defaults to English explanations', () => {
    const prompt = buildJournalCorrectPrompt('German', 'Ich gehe nach Schule.');
    expect(prompt).toContain('an English speaker learning German');
    expect(prompt).toContain('brief explanation in English');
    expect(prompt).toContain('brief English explanation');
  });

  test('requests Spanish explanations when gloss language is Spanish', () => {
    const prompt = buildJournalCorrectPrompt('German', 'Ich gehe nach Schule.', 'Spanish');
    expect(prompt).toContain('a Spanish speaker learning German');
    expect(prompt).toContain('brief explanation in Spanish');
    expect(prompt).toContain('brief Spanish explanation');
    expect(prompt).not.toContain('English');
  });
});
