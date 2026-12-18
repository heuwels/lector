import { describe, expect, it } from 'vitest';
import en from '@/i18n/messages/en';
import { getTranslator } from '@/i18n/translator';

describe('admin messages', () => {
  const t = getTranslator('admin');

  it('names the comped plan', () => {
    expect(t('plan.comped', { plan: 'plus' })).toBe('comped · Plus');
    expect(t('plan.comped', { plan: 'cloud' })).toBe('comped · Cloud');
    expect(t('actions.comped', { email: 'a@example.com', plan: 'plus' })).toBe(
      'Comped a@example.com → Plus',
    );
    expect(t('actions.comped', { email: 'a@example.com', plan: 'cloud' })).toBe(
      'Comped a@example.com → Cloud',
    );
  });

  it('groups the digits of the usage counts only', () => {
    expect(t('stats.fromFree', { count: 12345 })).toBe('12,345 from Free');
    expect(
      t('stats.phraseContextFromFree', { phrases: 1200, contexts: 3400, dayPeriod: '2026-12-18' }),
    ).toBe('1,200 / 3,400 from Free · 2026-12-18');
    expect(t('users.usageTranslations', { glosses: 1000, phrases: 2000, contexts: 3000 })).toBe(
      '1,000 gloss/mo · 2,000 phrase/day · 3,000 context/day',
    );
    expect(t('users.usageAi', { requests: 1500, chars: 250000 })).toBe(
      '1,500 rich AI/mo · 250,000 TTS chars/mo',
    );
    expect(t('users.libraryCounts', { lessons: 1234, vocab: 5678 })).toBe(
      '1234 lessons · 5678 vocab',
    );
    expect(t('users.shown', { shown: 3, total: 1200 })).toBe('3 of 1200');
  });

  it('holds a success text and a failure text for each menu action', () => {
    const pairs = Object.entries(en.admin.actions).filter(([, value]) => typeof value === 'object');
    expect(pairs.map(([key]) => key).sort()).toEqual([
      'forceVerify',
      'passwordReset',
      'resendVerification',
      'resetMfa',
      'resyncPaddle',
      'revokeSessions',
    ]);
    for (const [, value] of pairs) {
      expect(Object.keys(value).sort()).toEqual(['done', 'failed']);
    }
    expect(t('actions.resetMfa.done', { email: 'a@example.com' })).toBe(
      'MFA reset — a@example.com',
    );
    expect(t('actions.resetMfa.failed')).toBe('MFA reset failed');
  });
});
