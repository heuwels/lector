import '../test-guard';
import { describe, expect, test } from 'bun:test';
import { buildExplainPrompt } from './explain';

describe('buildExplainPrompt — gloss language', () => {
  test('defaults to English', () => {
    const prompt = buildExplainPrompt('German', 'Der Hund schläft.', 'The dog sleeps.', 'Hund');
    expect(prompt).toContain('Write your explanation in English.');
  });

  test('requests the configured gloss language', () => {
    const prompt = buildExplainPrompt(
      'German',
      'Der Hund schläft.',
      'El perro duerme.',
      'Hund',
      'Spanish',
    );
    expect(prompt).toContain('Write your explanation in Spanish.');
    expect(prompt).not.toContain('English');
  });
});
