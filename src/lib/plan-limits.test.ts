import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  phraseSelectionLimitPayload,
  planLimitAction,
  planLimitCopy,
  planLimitUpgradeLine,
  recommendedUpgrade,
  type PlanLimitPayload,
} from './plan-limits';

describe('plan-limit upgrade routing', () => {
  it('routes Free to Cloud and lets Plus use BYOK', () => {
    expect(recommendedUpgrade('free')).toBe('cloud');
    expect(recommendedUpgrade('cloud')).toBe('plus');
    expect(recommendedUpgrade('plus')).toBe('byok');
    expect(recommendedUpgrade('unlimited')).toBeNull();
  });

  it('does not upsell an account already paying with its own key', () => {
    expect(recommendedUpgrade('free', true)).toBeNull();
    expect(recommendedUpgrade('cloud', true)).toBeNull();
  });

  it('only exposes safe navigation targets', () => {
    expect(planLimitAction('cloud')).toEqual({
      label: 'Upgrade to Cloud',
      href: '/subscribe',
    });
    expect(planLimitAction('byok')).toEqual({
      label: 'Add API key',
      href: '/settings#byok',
    });
    expect(planLimitAction('plus')).toBeNull();
    expect(planLimitAction(null)).toBeNull();
  });

  it('offers BYOK only for AI-backed limits', () => {
    expect(planLimitUpgradeLine('wordGlossesPerMonth', 'cloud')).toContain('own AI key');
    expect(planLimitUpgradeLine('ttsCharsPerMonth', 'cloud')).toBe('Cloud lifts this limit.');
    expect(planLimitUpgradeLine('maxCollections', 'cloud')).toBe('Cloud lifts this limit.');
    expect(planLimitUpgradeLine('ttsCharsPerMonth', 'byok')).toBe('');
    expect(planLimitAction('byok', 'ttsCharsPerMonth')).toBeNull();
  });

  it('preflights the Free six-word phrase boundary before a provider call', () => {
    const entitlements = {
      plan: 'free',
      byok: false,
      limits: { phraseSelectionWords: 6 },
    };

    expect(phraseSelectionLimitPayload(entitlements, 6)).toBeNull();
    expect(phraseSelectionLimitPayload(entitlements, 7)).toMatchObject({
      error: 'plan_limit',
      metric: 'phraseSelectionWords',
      limit: 6,
      requested: 7,
      plan: 'free',
      upgrade: 'cloud',
    });
  });
});

describe('plan-limit prompt text', () => {
  const payload = (metric: string, limit: number, used = 0): PlanLimitPayload => ({
    error: 'plan_limit',
    metric,
    limit,
    used,
    requested: 1,
    plan: 'free',
    upgrade: 'cloud',
  });

  beforeAll(() => {
    vi.stubGlobal('navigator', { languages: ['en-US'] });
  });

  it('groups the digits of a count, but not of the phrase length', () => {
    expect(planLimitCopy(payload('journalWordsPerMonth', 1000, 1234))).toEqual({
      title: 'Monthly journal limit reached',
      body: "You've written 1,234 of 1,000 journal words this month.",
    });
    expect(planLimitCopy(payload('phraseSelectionWords', 6)).body).toBe(
      'Phrase lookups are limited to 6 words on your plan.',
    );
    expect(planLimitCopy(payload('wordGlossesPerMonth', 1000)).body).toBe(
      "You've used this month's 1,000 managed dictionary-miss glosses. On-device dictionary lookups still work.",
    );
  });

  it('uses a different sentence when the plan has no AI lookups', () => {
    expect(planLimitCopy(payload('llmRequestsPerMonth', 0)).body).toBe(
      'Rich AI explanations use Cloud or your own API key.',
    );
    expect(planLimitCopy(payload('llmRequestsPerMonth', 1)).body).toBe(
      "You've used this month's 1 AI lookups.",
    );
    expect(planLimitCopy(payload('llmRequestsPerMonth', 2500)).body).toBe(
      "You've used this month's 2,500 AI lookups.",
    );
  });

  it('shows a byte limit in the largest unit that fits', () => {
    expect(planLimitCopy(payload('maxLessonTextBytes', 512)).body).toBe(
      'A Free lesson can contain up to 512 bytes of text.',
    );
    expect(planLimitCopy(payload('maxKnownWordBytes', 1536)).body).toBe(
      'A Free word key can contain up to 1.5 KiB.',
    );
    expect(planLimitCopy(payload('maxLessonTextBytesTotal', 2048 * 1024 * 1024)).body).toBe(
      'Free stores up to 2,048 MiB of lesson text.',
    );
  });

  it('uses the general text for a metric that has no text of its own', () => {
    const general = {
      title: 'Plan limit reached',
      body: 'This action is over your plan’s allowance.',
    };
    expect(planLimitCopy(payload('someNewMetric', 5))).toEqual(general);
    expect(planLimitCopy(payload('constructor', 5))).toEqual(general);
    expect(planLimitCopy(payload('', 5))).toEqual(general);
  });
});
