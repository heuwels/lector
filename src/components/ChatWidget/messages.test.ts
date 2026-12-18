import { describe, expect, it } from 'vitest';
import { getTranslator } from '@/i18n/translator';

describe('chat messages', () => {
  it('puts the language name in each sentence', () => {
    const t = getTranslator('chat.widget');
    expect(t('heading', { language: 'Afrikaans' })).toBe('Afrikaans Tutor');
    expect(t('subheading', { language: 'Afrikaans' })).toBe('Ask anything about Afrikaans');
    expect(t('empty', { language: 'Afrikaans' })).toBe('Ask a question about Afrikaans');
    expect(t('placeholder', { nativeName: 'Deutsch' })).toBe('Ask about Deutsch...');
    expect(t('provider', { provider: 'anthropic' })).toBe('via anthropic');
  });
});
