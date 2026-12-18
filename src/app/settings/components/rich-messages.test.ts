import { describe, expect, it } from 'vitest';
import { getTranslator } from '@/i18n/translator';

// Each sentence below was JSX text with elements in it. The message must give the same sentence.
const tag = (name: string) => (chunks: string) => `<${name}>${chunks}</${name}>`;

describe('settings messages with markup', () => {
  const t = getTranslator('settings');

  it('keeps the sentences of the Anki add-on steps', () => {
    expect(t.markup('anki.addon.stepToken', { section: tag('section'), code: tag('code') })).toBe(
      'Create an API token in <section>API Tokens</section> below, scoped to <code>anki</code>.',
    );
    expect(t.markup('anki.addon.stepInstall', { link: tag('a') })).toBe(
      'Install the add-on from <a>anki-addon in the Lector repository</a> (Anki Desktop 2.1.50+).',
    );
    expect(t.markup('anki.addon.stepConfigure', { code: tag('code') })).toBe(
      'In Anki, open Tools → Add-ons → Lector Sync → Config and set <code>api_url</code> to the address below and <code>api_token</code> to your token.',
    );
  });

  it('keeps the sentences of the AI provider hints', () => {
    expect(t.markup('llm.apiKeyHint', { link: tag('a') })).toBe(
      'Get your API key from <a>console.anthropic.com</a>',
    );
    expect(t.markup('llm.oauthLabel', { note: tag('span') })).toBe(
      'OAuth Token <span>(Pro/Team plan)</span>',
    );
    expect(t.markup('llm.oauthHint', { code: tag('code') })).toBe(
      'Uses your Claude Pro or Team subscription credits. Run <code>claude setup-token</code> to obtain a token. Note: slower initial startup than API keys.',
    );
    expect(t.markup('llm.endpointHint', { code: tag('code') })).toBe(
      "Base URL of your server — the app appends <code>/v1</code>. It's called server-side, so localhost works even when lector is hosted elsewhere.",
    );
    expect(t.markup('llm.modelHint', { code: tag('code') })).toBe(
      'Pick from the fetched list (servers like LM Studio & Ollama report it via <code>/v1/models</code>) or just type any model name your server accepts.',
    );
  });

  it('keeps the sentences with a link or a value in them', () => {
    expect(t.markup('tts.upgradeNote', { link: tag('a') })).toBe(
      "Want Lector's managed voice? <a>Upgrade to Cloud</a>. Adding your own AI key does not change audio because voice usage is hosted by Lector.",
    );
    expect(t.markup('twoFactor.manualKey', { secret: () => '<code>KEY</code>' })).toBe(
      'Can’t scan? Enter this key manually: <code>KEY</code>',
    );
    expect(t('tts.espeakNote', { language: 'Esperanto' })).toBe(
      "Esperanto is spoken by eSpeak NG, a synthesized voice hosted by Lector — the only text-to-speech engine that exists for Esperanto. It sounds robotic but pronounces every word exactly, and it's included on every plan.",
    );
    expect(t('tts.speedValue', { speed: '1.0' })).toBe('1.0x');
  });

  it('builds the token summary and the confirmation as one message', () => {
    expect(t('apiTokens.usedSummary', { created: '1/2/2026', lastUsed: '3/4/2026' })).toBe(
      'Created 1/2/2026 · Last used 3/4/2026',
    );
    expect(t('apiTokens.neverUsedSummary', { created: '1/2/2026' })).toBe(
      'Created 1/2/2026 · Never used',
    );
    expect(t('apiTokens.revokeConfirm', { name: 'CLI' })).toBe(
      'Revoke token "CLI"? This cannot be undone.',
    );
    expect(t('apiTokens.connectAssistant.copied', { label: 'Endpoint' })).toBe('Endpoint copied');
  });
});
