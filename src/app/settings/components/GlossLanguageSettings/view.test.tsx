import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import I18nProvider from '@/i18n/provider';
import type { GlossLanguageState } from '@/lib/gloss-language';
import { LANGUAGES } from '@/lib/languages';
import { GlossLanguageSettingsView } from './view';

const noop = () => {};

const STATE: GlossLanguageState = {
  offered: [
    { code: 'en', name: 'English', native: 'English' },
    { code: 'es', name: 'Spanish', native: LANGUAGES.es.native },
  ],
  default: 'es',
  overrides: { grc: 'en' },
  languages: [
    { language: 'de', override: null, requested: 'es', effective: 'es', fallbackReason: null },
    {
      language: 'es',
      override: null,
      requested: 'es',
      effective: 'en',
      fallbackReason: 'same-as-study',
    },
    { language: 'grc', override: 'en', requested: 'en', effective: 'en', fallbackReason: null },
  ],
};

function render(state: GlossLanguageState = STATE) {
  return renderToStaticMarkup(
    <I18nProvider>
      <GlossLanguageSettingsView
        state={state}
        studyLanguages={['de', 'es', 'grc']}
        pending={false}
        onDefaultChange={noop}
        onOverrideChange={noop}
      />
    </I18nProvider>,
  );
}

describe('GlossLanguageSettingsView', () => {
  it('renders the account default control with the offered languages', () => {
    const markup = render();
    expect(markup).toContain('Default language for meanings');
    expect(markup).toContain('data-testid="gloss-language-default"');
    expect(markup).toMatch(/<option value="es" selected="">/);
  });

  it('renders one "Meanings in" select per study language, with a default option', () => {
    const markup = render();
    for (const code of ['de', 'es', 'grc']) {
      expect(markup).toContain(`data-testid="gloss-language-override-${code}"`);
    }
    expect(markup.match(/Meanings in<\/label>/g)).toHaveLength(3);
    expect(markup).toContain(`Default (${LANGUAGES.es.native})`);
  });

  it('never offers a study language as its own gloss language', () => {
    const markup = render();
    const spanishRow = markup.split('data-testid="gloss-language-es"')[1].split('</li>')[0];
    expect(spanishRow).not.toContain('<option value="es"');
    const germanRow = markup.split('data-testid="gloss-language-de"')[1].split('</li>')[0];
    expect(germanRow).toContain('<option value="es"');
  });

  it('shows a notice only on the study language that falls back', () => {
    const markup = render();
    expect(markup).toContain('data-testid="gloss-language-notice-es"');
    expect(markup).not.toContain('data-testid="gloss-language-notice-de"');
    expect(markup).toContain('role="status"');
  });

  it('keeps a stored override that the server no longer offers visible in its select', () => {
    const markup = render({
      ...STATE,
      overrides: { de: 'fr' },
      languages: [
        {
          language: 'de',
          override: 'fr',
          requested: 'fr',
          effective: 'en',
          fallbackReason: 'not-offered',
        },
      ],
    });
    expect(markup).toMatch(/<option value="fr" selected="">[^<]+\(not available\)<\/option>/);
    expect(markup).toContain(`Meanings in ${LANGUAGES.fr.native} are not ready for this language.`);
  });
});
