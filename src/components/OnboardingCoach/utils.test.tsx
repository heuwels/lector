import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import I18nProvider from '@/i18n/provider';
import { getTranslator } from '@/i18n/translator';
import OnboardingCoach from './index';
import { getContent } from './utils';

describe('getContent', () => {
  const content = (stage: Parameters<typeof getContent>[0]['stage'], savedCount: number) =>
    getContent({ stage, savedCount, t: getTranslator('setup.coach') });

  it('gives the lookup text', () => {
    expect(content('lookup', 0)).toMatchObject({
      eyebrow: 'Try the reader',
      title: 'Choose any highlighted word',
      body: 'Coloured words are still new to you. Tap or click one to see its meaning here in the lesson.',
    });
  });

  it('changes the save text after the first word', () => {
    expect(content('save', 0)).toMatchObject({
      eyebrow: '0 of 3 ready',
      title: 'Add this word to your review',
      body: 'Choose level 1-4 in the definition panel. You will see this word fill the review progress below.',
    });
    expect(content('save', 1)).toMatchObject({
      eyebrow: '1 of 3 ready',
      title: 'Choose another useful word',
      body: 'Close the definition, choose a different highlighted word, then set its level to add it.',
    });
  });

  it('shows three words at most in the count', () => {
    expect(content('save', 7).eyebrow).toBe('3 of 3 ready');
    expect(content('phrase', 5)).toMatchObject({
      eyebrow: '3 of 3 ready',
      title: 'Now translate a whole phrase',
    });
  });

  it('gives the practice text', () => {
    expect(content('practice', 3)).toMatchObject({
      eyebrow: 'Your mini-review is ready',
      title: 'Practise the words you just read',
      body: 'Three quick cards will close the loop while the lesson is still fresh.',
    });
  });
});

describe('OnboardingCoach', () => {
  it('renders the English text and the accessible names', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <OnboardingCoach stage="save" savedCount={1} savedWords={['huis']} />
      </I18nProvider>,
    );
    expect(html).toContain('aria-label="Guided first lesson"');
    expect(html).toContain('aria-label="1 of 3 review words ready"');
    expect(html).toContain('>huis</span>');
    expect(html).toContain('>Word 2</span>');
    expect(html).toContain('>Word 3</span>');
    expect(html).not.toContain('Start 3-word practice');
  });

  it('shows the practice button in the practice stage', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <OnboardingCoach
          stage="practice"
          savedCount={3}
          savedWords={[]}
          onStartPractice={() => {}}
        />
      </I18nProvider>,
    );
    expect(html).toContain('Start 3-word practice</button>');
  });
});
