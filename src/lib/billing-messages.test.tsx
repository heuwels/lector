import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { getTranslator } from '@/i18n/translator';

/** The billing messages that hold a select rule, a tag or a price argument. */
describe('billing messages', () => {
  beforeAll(() => {
    vi.stubGlobal('navigator', { languages: ['en-US'] });
  });

  it('names the billing cycle in the plan sentences', () => {
    const t = getTranslator('billing.cloudPlan');
    expect(t('activeWithCycle', { plan: 'Cloud Plus', cycle: 'year' })).toBe(
      'Cloud Plus (annual billing) is active for this account.',
    );
    expect(t('activeWithCycle', { plan: 'Cloud', cycle: 'month' })).toBe(
      'Cloud (monthly billing) is active for this account.',
    );
    expect(t('change.option', { plan: 'Cloud Plus', cycle: 'year' })).toBe('Cloud Plus — annual');
    expect(t('change.previewHeading', { plan: 'Cloud', cycle: 'month' })).toBe(
      'Change to Cloud — monthly',
    );
    expect(t('change.intro', { plan: 'Cloud', cycle: 'month' })).toBe(
      "You are on Cloud with monthly billing. Select a different plan below. Review Paddle's tax and proration calculation before you confirm.",
    );
    expect(t('changePending', { plan: 'Cloud Plus', cycle: 'year' })).toBe(
      'Paddle accepted your change to Cloud Plus — annual. This page will update as soon as the signed webhook arrives.',
    );
  });

  it('keeps the prices and the currency sign of the subscribe screen', () => {
    const t = getTranslator('billing.subscribe');
    const tags = {
      amount: (chunks: string) => `[${chunks}]`,
      rest: (chunks: string) => chunks,
      nowrap: (chunks: string) => chunks,
    };
    expect(t('action.trial', { price: '$5' })).toBe('Start $1 trial — renews at $5/month');
    expect(t('action.annual', { price: '$120' })).toBe('Subscribe — $120/year');
    expect(t('action.monthly', { price: '$12' })).toBe('Subscribe — $12/month');
    expect(t.markup('price.trial', { price: '$5', ...tags })).toBe(
      '[$1] for the first month, then $5/month',
    );
    expect(t.markup('price.annual', { price: '$50', ...tags })).toBe(
      '[$50]/year — two months free',
    );
    expect(t.markup('price.monthly', { price: '$5', ...tags })).toBe('[$5]/month');
    expect(t.markup('price.free', tags)).toBe('[$0] forever');
    expect(t.markup('promoReady', { promo: 'SPRING', strong: (chunks) => chunks })).toBe(
      "Code SPRING is ready. We'll apply it when you continue, and the discounted total shows at checkout.",
    );
    expect(t.markup('promoUnknown', { promo: 'SPRING', strong: (chunks) => chunks })).toBe(
      "The code SPRING isn't valid or has expired. Every plan below is still available at its usual price.",
    );
  });

  it('selects the introduction and the key hint of the own-key block', () => {
    const t = getTranslator('billing.byok');
    const tail =
      ' Your key is encrypted at rest and never shown again. BYOK does not enable managed voices; those remain a Cloud benefit.';
    expect(t('intro', { plan: 'free' })).toBe(
      'Free includes a small managed Gemini allowance. Add your own OpenRouter or Anthropic key to keep translating after that allowance and unlock richer AI actions without subscribing.' +
        tail,
    );
    expect(t('intro', { plan: 'paid' })).toBe(
      'Use your own OpenRouter or Anthropic account for translations, explanations, journal corrections, and chat instead of the managed AI allowance.' +
        tail,
    );
    const label = (keep: string) =>
      renderToStaticMarkup(
        <>
          {t.rich('keyLabel', {
            provider: 'OpenRouter',
            keep,
            hint: (chunks) => <span>{chunks}</span>,
          })}
        </>,
      );
    expect(label('yes')).toBe('OpenRouter API key <span>(leave blank to keep it)</span>');
    expect(label('no')).toBe('OpenRouter API key ');
  });
});
