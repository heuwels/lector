import '../test-guard';
import { describe, expect, test } from 'bun:test';
import { buildExplainPrompt } from './explain';

describe('buildExplainPrompt — gloss language', () => {
  test('adds no language line for the English default', () => {
    const prompt = buildExplainPrompt('German', 'Der Hund schläft.', 'The dog sleeps.', 'Hund');
    expect(prompt).not.toContain('Write your explanation in');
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
