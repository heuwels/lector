import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import I18nProvider from '@/i18n/provider';
import { LANGUAGES, type LanguageCode } from '@/lib/languages';
import TTSSettings from './index';

// The speech settings of each language pack, as the settings page shows them.
// The language specs in e2e/ made these assertions in a browser before. The
// pack data decides the result, so a render of the component is enough.

const active = vi.hoisted(() => ({ code: 'af' }));

vi.mock('@/utils/hooks', () => ({
  useActiveLanguage: () => LANGUAGES[active.code as LanguageCode],
}));

function render(language: LanguageCode): string {
  active.code = language;
  return renderToStaticMarkup(
    <I18nProvider>
      <TTSSettings />
    </I18nProvider>,
  );
}

/** True when the markup holds a button with this exact text. */
function hasButton(html: string, name: string): boolean {
  return new RegExp(`<button[^>]*>${name}</button>`).test(html);
}

// The locale of the Google voice that each old spec named in its title.
const GOOGLE_VOICE: Array<[LanguageCode, string]> = [
  ['pl', 'pl-PL'],
  ['cs', 'cs-CZ'],
  ['he', 'he-IL'],
  ['el', 'el-GR'],
  ['nb', 'nb-NO'],
  ['fi', 'fi-FI'],
  ['tr', 'tr-TR'],
  ['sv', 'sv-SE'],
  ['uk', 'uk-UA'],
  ['hu', 'hu-HU'],
  ['id', 'id-ID'],
  ['hi', 'hi-IN'],
];

describe('TTS settings of the language packs', () => {
  it.each(GOOGLE_VOICE)('%s offers the engine choice for a %s voice', (language, locale) => {
    const pack = LANGUAGES[language];
    expect(pack.pronunciation.audio).toContain('google');
    expect(pack.ttsCode).toBe(locale);
    expect(pack.ttsVoice?.startsWith(`${locale}-`)).toBe(true);

    const html = render(language);
    expect(html).toContain('data-testid="tts-settings"');
    expect(hasButton(html, 'Managed voice')).toBe(true);
    expect(hasButton(html, 'Browser Built-in')).toBe(true);
    expect(html).not.toContain('data-testid="espeak-voice-note"');
    expect(html).not.toContain('data-testid="no-audio-note"');
  });

  it.each(['gd', 'eo'] as const)('%s shows the eSpeak note and no engine choice', (language) => {
    expect(LANGUAGES[language].pronunciation.audio).toEqual(['espeak']);

    const html = render(language);
    expect(html).toContain('data-testid="tts-settings"');
    expect(html).toContain('data-testid="espeak-voice-note"');
    expect(hasButton(html, 'Managed voice')).toBe(false);
    expect(hasButton(html, 'Browser Built-in')).toBe(false);
    // The voice test stays available for a synthesized voice.
    expect(hasButton(html, 'Test Voice')).toBe(true);
  });

  it('la shows the no-audio note and no voice controls', () => {
    expect(LANGUAGES.la.pronunciation.audio).toBe('none');

    const html = render('la');
    expect(html).toContain('data-testid="tts-settings"');
    expect(html).toContain('data-testid="no-audio-note"');
    expect(hasButton(html, 'Managed voice')).toBe(false);
    expect(hasButton(html, 'Test Voice')).toBe(false);
  });

  it('offers the speak-on-word-click toggle with On selected by default', () => {
    const html = render('af');
    expect(html).toContain('data-testid="speak-on-word-click-on"');
    expect(html).toContain('data-testid="speak-on-word-click-off"');
    // The default is On: the selected button carries the primary fill, the
    // other one the secondary outline.
    const on = html.match(/<button[^>]*data-testid="speak-on-word-click-on"[^>]*>/)?.[0] ?? '';
    const off = html.match(/<button[^>]*data-testid="speak-on-word-click-off"[^>]*>/)?.[0] ?? '';
    expect(on).toContain('bg-primary');
    expect(on).not.toContain('bg-secondary');
    expect(off).toContain('bg-secondary');
    expect(off).not.toContain('bg-primary');
  });
});
