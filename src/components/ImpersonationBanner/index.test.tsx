import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import I18nProvider from '@/i18n/provider';
import { getTranslator } from '@/i18n/translator';
import ImpersonationBanner from '.';

function banner(status: Parameters<typeof ImpersonationBanner>[0]['status']): string {
  return renderToStaticMarkup(
    <I18nProvider>
      <ImpersonationBanner status={status} />
    </I18nProvider>,
  );
}

describe('ImpersonationBanner', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the target and the time that remains in one sentence', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-25T18:00:00Z'));
    const html = banner({
      active: true,
      targetUserId: 'user-1',
      targetEmail: 'reader@example.com',
      expiresAt: '2026-06-25T18:09:05Z',
    });
    expect(html).toContain(
      '<span>Viewing as <strong>reader@example.com</strong> · read-only · 9:05 left</span>',
    );
    expect(html).toContain('>Exit</button>');
  });

  it('shows no time when the grant has no end, and the user id when it has no email', () => {
    const html = banner({ active: true, targetUserId: 'user-1', targetEmail: null });
    expect(html).toContain('<span>Viewing as <strong>user-1</strong> · read-only</span>');
  });
});

describe('auth messages with markup', () => {
  const plain = (chunks: string) => chunks;

  it('keeps the price sentences and the install guide sentence of the register page', () => {
    const t = getTranslator('auth.register');
    expect(t('priceWithTrial')).toBe(
      'Your first month costs $1. After that, plans start at $5 a month. You can cancel at any time.',
    );
    expect(t('price')).toBe('Plans start at $5 a month. You can cancel at any time.');
    expect(t.markup('selfHost', { link: plain })).toBe(
      'Lector is free when you host it yourself. Read the install guide.',
    );
  });

  it('puts the email address in the sentence', () => {
    const email = 'reader@example.com';
    expect(getTranslator('auth.login').markup('unverified', { email, highlight: plain })).toBe(
      "reader@example.com hasn't been verified yet. Check your inbox for the link.",
    );
    expect(
      getTranslator('auth.register').markup('verificationSent', { email, highlight: plain }),
    ).toBe(
      'We sent a verification link to reader@example.com. Click it to activate your account, then sign in.',
    );
    expect(
      getTranslator('auth.resetPassword').markup('linkSent', { email, highlight: plain }),
    ).toBe('If an account exists for reader@example.com, a reset link is on its way.');
  });
});
