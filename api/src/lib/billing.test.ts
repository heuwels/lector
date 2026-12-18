import '../test-guard';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { createHmac } from 'crypto';
import { db } from '../db';
import {
  applyPaddleEvent,
  assertBillingBootable,
  billingConfig,
  isEntitledStatus,
  makeBillingMiddleware,
  normalizeDiscountCode,
  parseBillingMode,
  parseDiscountCodes,
  parseExemptEmails,
  hasFreeAccess,
  knownBillingPrices,
  parseFreeTierCutoff,
  parseFreeTierEnabled,
  signupOffer,
  trialPriceFor,
  parseTrialOfferEnabled,
  trialPricesFromEnv,
  parsePaddleEnvironment,
  resolveBillingStatus,
  resolveDiscount,
  verifyPaddleSignature,
  type CreateTransaction,
} from './billing';
import { makeBillingRoutes } from '../routes/billing';
import { makeSessionMiddleware } from './session';
import type { AuthEngine } from './accounts';
import type { PaddleBillingOperations } from './paddle-billing';

const SECRET = 'pdl_ntfset_test_secret';
const NOW = 1_700_000_000;

function resetBillingTables() {
  db.prepare('DELETE FROM billing_subscriptions').run();
  db.prepare('DELETE FROM billing_customers').run();
}

// These tables are process-global in the Bun suite. Leave no paid mirror row
// behind for later Free-tier route tests that share the same test database.
afterEach(resetBillingTables);

function sign(body: string, ts: number = NOW, secret: string = SECRET): string {
  const h1 = createHmac('sha256', secret).update(`${ts}:${body}`).digest('hex');
  return `ts=${ts};h1=${h1}`;
}

function subscriptionEvent(overrides: {
  id?: string;
  status?: string;
  customerId?: string;
  occurredAt?: string;
  lectorUserId?: string;
  priceId?: string;
  periodEnd?: string;
  scheduledAction?: string;
}) {
  return {
    event_type: 'subscription.updated',
    occurred_at: overrides.occurredAt ?? '2026-07-08T00:00:00Z',
    data: {
      id: overrides.id ?? 'sub_1',
      status: overrides.status ?? 'active',
      customer_id: overrides.customerId ?? 'ctm_1',
      custom_data: overrides.lectorUserId ? { lectorUserId: overrides.lectorUserId } : null,
      current_billing_period: overrides.periodEnd ? { ends_at: overrides.periodEnd } : null,
      scheduled_change: overrides.scheduledAction ? { action: overrides.scheduledAction } : null,
      items: [{ price: { id: overrides.priceId ?? 'pri_monthly' } }],
    },
  };
}

function customerEvent(overrides: { id?: string; email?: string; occurredAt?: string }) {
  return {
    event_type: 'customer.created',
    occurred_at: overrides.occurredAt ?? '2026-07-08T00:00:00Z',
    data: {
      id: overrides.id ?? 'ctm_1',
      email: overrides.email ?? 'buyer@example.com',
    },
  };
}

describe('billing env parsing', () => {
  test('LECTOR_BILLING: unset/empty → off, paddle → paddle, junk → throws', () => {
    expect(parseBillingMode(undefined)).toBe('off');
    expect(parseBillingMode('')).toBe('off');
    expect(parseBillingMode('  ')).toBe('off');
    expect(parseBillingMode('paddle')).toBe('paddle');
    expect(() => parseBillingMode('stripe')).toThrow(/Invalid LECTOR_BILLING/);
    expect(() => parseBillingMode('Paddle')).toThrow(/Invalid LECTOR_BILLING/);
  });

  test('PADDLE_ENV: unset → production, sandbox honoured, junk → throws', () => {
    expect(parsePaddleEnvironment(undefined)).toBe('production');
    expect(parsePaddleEnvironment('')).toBe('production');
    expect(parsePaddleEnvironment('production')).toBe('production');
    expect(parsePaddleEnvironment('sandbox')).toBe('sandbox');
    expect(() => parsePaddleEnvironment('staging')).toThrow(/Invalid PADDLE_ENV/);
  });

  test('LECTOR_FREE_TIER is strict and defaults off', () => {
    expect(parseFreeTierEnabled(undefined)).toBe(false);
    expect(parseFreeTierEnabled('')).toBe(false);
    expect(parseFreeTierEnabled('false')).toBe(false);
    expect(parseFreeTierEnabled('true')).toBe(true);
    expect(() => parseFreeTierEnabled('TRUE')).toThrow(/Invalid LECTOR_FREE_TIER/);
    expect(() => parseFreeTierEnabled(' true ')).toThrow(/Invalid LECTOR_FREE_TIER/);
    expect(() => parseFreeTierEnabled('1')).toThrow(/Invalid LECTOR_FREE_TIER/);
  });

  test('LECTOR_FREE_TIER_CUTOFF needs an ISO instant with a zone', () => {
    expect(parseFreeTierCutoff(undefined)).toBeNull();
    expect(parseFreeTierCutoff('  ')).toBeNull();
    expect(parseFreeTierCutoff('2026-12-01T00:00:00Z')).toBe(Date.UTC(2026, 11, 1));
    expect(parseFreeTierCutoff('2026-12-01T11:00:00+11:00')).toBe(Date.UTC(2026, 11, 1));
    expect(() => parseFreeTierCutoff('2026-12-01')).toThrow(/Invalid LECTOR_FREE_TIER_CUTOFF/);
    expect(() => parseFreeTierCutoff('2026-12-01T00:00:00')).toThrow(
      /Invalid LECTOR_FREE_TIER_CUTOFF/,
    );
    expect(() => parseFreeTierCutoff('soon')).toThrow(/Invalid LECTOR_FREE_TIER_CUTOFF/);
  });

  test('a cutoff without Free refuses to boot', () => {
    expect(() =>
      assertBillingBootable('paddle', true, true, true, {
        enabled: false,
        cutoffSet: true,
        production: false,
        hasTurnstileSecret: false,
        hasTurnstileSiteKey: false,
      }),
    ).toThrow(/LECTOR_FREE_TIER_CUTOFF requires LECTOR_FREE_TIER=true/);
  });

  test('Free access: the cutoff keeps earlier accounts and locks later accounts', () => {
    const cutoff = Date.UTC(2026, 11, 1);
    const created: Record<string, number | null> = {
      early: cutoff - 1,
      onTheDay: cutoff,
      late: cutoff + 1,
      unknown: null,
    };
    const opts = {
      freeTierEnabled: true,
      freeTierCutoffMs: cutoff,
      resolveCreatedAtMs: (id: string) => created[id] ?? null,
    };
    expect(hasFreeAccess(opts, 'early')).toBe(true);
    expect(hasFreeAccess(opts, 'onTheDay')).toBe(false);
    expect(hasFreeAccess(opts, 'late')).toBe(false);
    expect(hasFreeAccess(opts, 'unknown')).toBe(false);
    expect(hasFreeAccess({ ...opts, freeTierCutoffMs: null }, 'late')).toBe(true);
    expect(hasFreeAccess({ ...opts, freeTierEnabled: false }, 'early')).toBe(false);
  });

  test('a trial price replaces only the monthly price of a first-time subscriber', () => {
    const cfg = {
      prices: [
        { id: 'pri_cloud_month', plan: 'cloud', cycle: 'month' },
        { id: 'pri_cloud_year', plan: 'cloud', cycle: 'year' },
        { id: 'pri_plus_month', plan: 'plus', cycle: 'month' },
      ],
      trialPrices: [{ id: 'pri_cloud_trial', plan: 'cloud', cycle: 'month' }],
    } as const;
    expect(trialPriceFor(cfg, cfg.prices[0], 0)?.id).toBe('pri_cloud_trial');
    expect(trialPriceFor(cfg, cfg.prices[0], 1)).toBeNull();
    expect(trialPriceFor(cfg, cfg.prices[1], 0)).toBeNull();
    expect(trialPriceFor(cfg, cfg.prices[2], 0)).toBeNull();
    expect(knownBillingPrices(cfg).map((p) => p.id)).toEqual([
      'pri_cloud_month',
      'pri_cloud_year',
      'pri_plus_month',
      'pri_cloud_trial',
    ]);
    expect(trialPriceFor({ ...cfg, trialOfferEnabled: false }, cfg.prices[0], 0)).toBeNull();
  });

  test('LECTOR_TRIAL_OFFER stops the offer only with the value false', () => {
    expect(parseTrialOfferEnabled(undefined)).toBe(true);
    expect(parseTrialOfferEnabled('')).toBe(true);
    expect(parseTrialOfferEnabled('true')).toBe(true);
    expect(parseTrialOfferEnabled(' FALSE ')).toBe(false);
  });

  test('a trial price id stays known without the standard monthly price', () => {
    const trials = trialPricesFromEnv(
      {
        PADDLE_PRICE_MONTHLY_TRIAL: 'pri_cloud_trial',
        PADDLE_PRICE_PLUS_MONTHLY_TRIAL: 'pri_plus_trial',
      },
      [{ id: 'pri_cloud_month', plan: 'cloud', cycle: 'month' }],
    );
    expect(trials).toEqual([
      { id: 'pri_cloud_trial', plan: 'cloud', cycle: 'month' },
      { id: 'pri_plus_trial', plan: 'plus', cycle: 'month' },
    ]);
  });

  test('PADDLE_DISCOUNT_CODES: maps normalized code words to Paddle discount ids', () => {
    const codes = parseDiscountCodes(
      '{"PRODUCTHUNT":"dsc_01k_ph"," winback25 ":"dsc_01m_wb","launch":"dsc_01n_l"}',
    );
    expect(codes.get('PRODUCTHUNT')).toBe('dsc_01k_ph');
    expect(codes.get('WINBACK25')).toBe('dsc_01m_wb');
    expect(codes.get('LAUNCH')).toBe('dsc_01n_l');
    expect(codes.size).toBe(3);
  });

  test('PADDLE_DISCOUNT_CODES: unset, empty, and malformed all mean coupons off', () => {
    expect(parseDiscountCodes(undefined).size).toBe(0);
    expect(parseDiscountCodes('').size).toBe(0);
    expect(parseDiscountCodes('   ').size).toBe(0);
    // Warn and drop, never throw: a broken map means nobody gets a discount,
    // which is the safe direction. Refusing to boot would be worse.
    expect(parseDiscountCodes('{not json').size).toBe(0);
    expect(parseDiscountCodes('["PRODUCTHUNT","dsc_01k"]').size).toBe(0);
    expect(parseDiscountCodes('"PRODUCTHUNT"').size).toBe(0);
  });

  test('PADDLE_DISCOUNT_CODES: drops entries that could never work', () => {
    const codes = parseDiscountCodes(
      JSON.stringify({
        PRODUCTHUNT: 'dsc_01k_ph',
        // A percentage where an id belongs — the mistake pricesFromEnv also guards.
        HALFOFF: '50',
        BADTYPE: 42,
        NULLED: null,
        // Not a usable code word: Paddle allows letters and numbers only.
        'WITH SPACE': 'dsc_01k_space',
        'HYPHEN-CODE': 'dsc_01k_hyphen',
        [`${'A'.repeat(33)}`]: 'dsc_01k_long',
      }),
    );
    expect([...codes.keys()]).toEqual(['PRODUCTHUNT']);
  });

  test('normalizeDiscountCode accepts Paddle code words and nothing else', () => {
    expect(normalizeDiscountCode('producthunt')).toBe('PRODUCTHUNT');
    expect(normalizeDiscountCode('  WinBack25  ')).toBe('WINBACK25');
    expect(normalizeDiscountCode('A'.repeat(32))).toBe('A'.repeat(32));
    expect(normalizeDiscountCode('A'.repeat(33))).toBeNull();
    expect(normalizeDiscountCode('')).toBeNull();
    // The underscore is what makes a raw Paddle id unresolvable by construction.
    expect(normalizeDiscountCode('dsc_01k_ph')).toBeNull();
    expect(normalizeDiscountCode(42)).toBeNull();
    expect(normalizeDiscountCode(null)).toBeNull();
  });

  test('resolveDiscount separates "no code" from "code that did not work"', () => {
    const codes = new Map([['PRODUCTHUNT', 'dsc_01k_ph']]);
    expect(resolveDiscount(codes, 'producthunt')).toEqual({
      outcome: 'applied',
      discountId: 'dsc_01k_ph',
    });
    expect(resolveDiscount(codes, undefined)).toEqual({ outcome: 'none', discountId: null });
    expect(resolveDiscount(codes, '')).toEqual({ outcome: 'none', discountId: null });
    expect(resolveDiscount(codes, '  ')).toEqual({ outcome: 'none', discountId: null });
    expect(resolveDiscount(codes, 'WINBACK25')).toEqual({ outcome: 'unknown', discountId: null });
    expect(resolveDiscount(codes, 'dsc_01k_ph')).toEqual({ outcome: 'unknown', discountId: null });
    expect(resolveDiscount(new Map(), 'PRODUCTHUNT')).toEqual({
      outcome: 'unknown',
      discountId: null,
    });
  });

  test('BILLING_EXEMPT_EMAILS: comma-separated, trimmed, lowercased', () => {
    const set = parseExemptEmails(' Boss@Lector.dev , tester@example.com ,, ');
    expect(set.has('boss@lector.dev')).toBe(true);
    expect(set.has('tester@example.com')).toBe(true);
    expect(set.size).toBe(2);
    expect(parseExemptEmails(undefined).size).toBe(0);
  });

  test('boot guard: paddle needs cloud proper, a webhook secret, and an API key', () => {
    expect(() => assertBillingBootable('off', false, false, false)).not.toThrow();
    expect(() => assertBillingBootable('paddle', true, true, true)).not.toThrow();
    expect(() => assertBillingBootable('paddle', false, true, true)).toThrow(/cloud proper/);
    expect(() => assertBillingBootable('paddle', true, false, true)).toThrow(
      /PADDLE_WEBHOOK_SECRET/,
    );
    expect(() => assertBillingBootable('paddle', true, true, false)).toThrow(/PADDLE_API_KEY/);
  });

  test('Free needs Paddle/cloud proper and production Turnstile; test mode stays network-free', () => {
    const managedTranslations = {
      llmProvider: 'openai',
      openAiCompatUrl: 'https://openrouter.ai/api/',
      hasOpenAiCompatApiKey: true,
      hasCheckoutPrice: true,
      hasGoogleTtsApiKey: true,
      byokAvailable: true,
      classifyWorkerEnabled: false,
      wordGlossModel: 'google/gemini-2.5-flash-lite',
      simplePhraseModel: 'google/gemini-2.5-flash-lite',
      simpleContextModel: 'google/gemini-2.5-flash-lite',
    };
    const freeTest = {
      enabled: true,
      production: false,
      hasTurnstileSecret: false,
      hasTurnstileSiteKey: false,
    };
    expect(() => assertBillingBootable('paddle', true, true, true, freeTest)).not.toThrow();
    expect(() => assertBillingBootable('off', true, true, true, freeTest)).toThrow(
      /LECTOR_BILLING=paddle/,
    );
    expect(() => assertBillingBootable('paddle', false, true, true, freeTest)).toThrow(
      /cloud proper/,
    );
    expect(() =>
      assertBillingBootable('paddle', true, true, true, {
        ...freeTest,
        production: true,
      }),
    ).toThrow(/TURNSTILE_SECRET_KEY.*TURNSTILE_SITE_KEY/);
    expect(() =>
      assertBillingBootable('paddle', true, true, true, {
        ...freeTest,
        production: true,
        hasTurnstileSecret: true,
        hasTurnstileSiteKey: true,
        ...managedTranslations,
      }),
    ).not.toThrow();
  });

  test('production Free pins every managed translation path to Gemini 2.5 on OpenRouter', () => {
    const base = {
      enabled: true,
      production: true,
      hasTurnstileSecret: true,
      hasTurnstileSiteKey: true,
      hasCheckoutPrice: true,
      hasGoogleTtsApiKey: true,
      byokAvailable: true,
      classifyWorkerEnabled: false,
      classifyLlmUrl: undefined as string | undefined,
      classifyLlmModel: undefined as string | undefined,
      llmProvider: 'openai',
      openAiCompatUrl: 'https://openrouter.ai/api',
      hasOpenAiCompatApiKey: true,
      wordGlossModel: 'google/gemini-2.5-flash-lite',
      simplePhraseModel: 'google/gemini-2.5-flash-lite',
      simpleContextModel: 'google/gemini-2.5-flash-lite',
    };
    const assert = (overrides: Partial<typeof base>) =>
      assertBillingBootable('paddle', true, true, true, { ...base, ...overrides });

    expect(() => assert({ hasCheckoutPrice: false })).toThrow(/PADDLE_PRICE_/);
    expect(() => assert({ hasGoogleTtsApiKey: false })).toThrow(/GOOGLE_CLOUD_API_KEY/);
    expect(() => assert({ byokAvailable: false })).toThrow(/BYOK_ENCRYPTION_KEY/);
    expect(() => assert({ classifyWorkerEnabled: true })).toThrow(
      /CLASSIFY_LLM_URL.*CLASSIFY_LLM_MODEL/,
    );
    expect(() =>
      assert({
        classifyWorkerEnabled: true,
        classifyLlmUrl: 'http://classifier.internal:1234',
        classifyLlmModel: 'gemma-classifier',
      }),
    ).not.toThrow();
    expect(() => assert({ llmProvider: 'anthropic' })).toThrow(/LLM_PROVIDER=openai/);
    expect(() => assert({ openAiCompatUrl: 'https://example.com' })).toThrow(/OPENAI_COMPAT_URL/);
    expect(() => assert({ hasOpenAiCompatApiKey: false })).toThrow(/OPENAI_COMPAT_API_KEY/);
    expect(() => assert({ wordGlossModel: undefined })).toThrow(/OPENAI_COMPAT_WORD_GLOSS_MODEL/);
    expect(() => assert({ simplePhraseModel: 'openai\/gpt-4o' })).toThrow(
      /OPENAI_COMPAT_SIMPLE_PHRASE_MODEL/,
    );
    expect(() => assert({ simpleContextModel: 'google\/gemini-3.1-flash-lite' })).toThrow(
      /OPENAI_COMPAT_SIMPLE_CONTEXT_MODEL/,
    );
    expect(() => assert({})).not.toThrow();
  });

  test('billing defaults off in this test env', () => {
    expect(billingConfig.mode).toBe('off');
    expect(billingConfig.enforced).toBe(false);
  });
});

describe('verifyPaddleSignature', () => {
  const body = '{"event_type":"subscription.updated"}';

  test('accepts a valid signature', () => {
    expect(verifyPaddleSignature(body, sign(body), SECRET, NOW)).toBe(true);
  });

  test('rejects a missing or malformed header', () => {
    expect(verifyPaddleSignature(body, undefined, SECRET, NOW)).toBe(false);
    expect(verifyPaddleSignature(body, '', SECRET, NOW)).toBe(false);
    expect(verifyPaddleSignature(body, 'garbage', SECRET, NOW)).toBe(false);
    expect(verifyPaddleSignature(body, 'ts=123', SECRET, NOW)).toBe(false);
    expect(verifyPaddleSignature(body, `h1=${'a'.repeat(64)}`, SECRET, NOW)).toBe(false);
  });

  test('rejects a tampered body and a wrong secret', () => {
    expect(verifyPaddleSignature(body + ' ', sign(body), SECRET, NOW)).toBe(false);
    expect(verifyPaddleSignature(body, sign(body, NOW, 'other_secret'), SECRET, NOW)).toBe(false);
  });

  test('rejects timestamps outside the replay window', () => {
    expect(verifyPaddleSignature(body, sign(body, NOW - 61), SECRET, NOW)).toBe(false);
    expect(verifyPaddleSignature(body, sign(body, NOW + 61), SECRET, NOW)).toBe(false);
    expect(verifyPaddleSignature(body, sign(body, NOW - 59), SECRET, NOW)).toBe(true);
  });

  test('accepts any matching h1 during secret rotation', () => {
    const good = createHmac('sha256', SECRET).update(`${NOW}:${body}`).digest('hex');
    const stale = 'f'.repeat(64);
    expect(verifyPaddleSignature(body, `ts=${NOW};h1=${stale};h1=${good}`, SECRET, NOW)).toBe(true);
    expect(verifyPaddleSignature(body, `ts=${NOW};h1=${stale},${good}`, SECRET, NOW)).toBe(true);
    expect(verifyPaddleSignature(body, `ts=${NOW};h1=${stale}`, SECRET, NOW)).toBe(false);
  });
});

describe('applyPaddleEvent', () => {
  beforeEach(resetBillingTables);

  test('mirrors customer events, lowercasing the email', () => {
    expect(applyPaddleEvent(customerEvent({ email: 'Buyer@Example.COM' }))).toBe('customer');
    const row = db
      .prepare('SELECT email FROM billing_customers WHERE paddleCustomerId = ?')
      .get('ctm_1') as { email: string };
    expect(row.email).toBe('buyer@example.com');
  });

  test('mirrors subscription events with price, period end, and custom_data tenant', () => {
    expect(
      applyPaddleEvent(
        subscriptionEvent({
          lectorUserId: 'u1',
          priceId: 'pri_x',
          periodEnd: '2026-08-08T00:00:00Z',
        }),
      ),
    ).toBe('subscription');
    const row = db
      .prepare('SELECT * FROM billing_subscriptions WHERE paddleSubscriptionId = ?')
      .get('sub_1') as Record<string, string>;
    expect(row.status).toBe('active');
    expect(row.userId).toBe('u1');
    expect(row.priceId).toBe('pri_x');
    expect(row.currentPeriodEnd).toBe('2026-08-08T00:00:00Z');
  });

  test('newer events win; replays and stragglers are stale', () => {
    applyPaddleEvent(subscriptionEvent({ status: 'active', occurredAt: '2026-07-08T00:00:02Z' }));
    // An older cancellation arriving late must not clobber the newer state.
    expect(
      applyPaddleEvent(
        subscriptionEvent({ status: 'canceled', occurredAt: '2026-07-08T00:00:01Z' }),
      ),
    ).toBe('stale');
    // Exact replay of the same event: also stale.
    expect(
      applyPaddleEvent(subscriptionEvent({ status: 'active', occurredAt: '2026-07-08T00:00:02Z' })),
    ).toBe('stale');
    let row = db.prepare('SELECT status FROM billing_subscriptions').get() as { status: string };
    expect(row.status).toBe('active');

    expect(
      applyPaddleEvent(
        subscriptionEvent({ status: 'canceled', occurredAt: '2026-07-08T00:00:03Z' }),
      ),
    ).toBe('subscription');
    row = db.prepare('SELECT status FROM billing_subscriptions').get() as { status: string };
    expect(row.status).toBe('canceled');
  });

  test('an update without custom_data keeps the stored tenant link', () => {
    applyPaddleEvent(subscriptionEvent({ lectorUserId: 'u1', occurredAt: '2026-07-08T00:00:01Z' }));
    applyPaddleEvent(subscriptionEvent({ status: 'past_due', occurredAt: '2026-07-08T00:00:02Z' }));
    const row = db.prepare('SELECT userId, status FROM billing_subscriptions').get() as {
      userId: string;
      status: string;
    };
    expect(row.userId).toBe('u1');
    expect(row.status).toBe('past_due');
  });

  test('irrelevant and malformed events are ignored, never thrown on', () => {
    expect(
      applyPaddleEvent({ event_type: 'transaction.completed', occurred_at: 'x', data: {} }),
    ).toBe('ignored');
    expect(applyPaddleEvent({})).toBe('ignored');
    expect(applyPaddleEvent({ event_type: 'subscription.updated' })).toBe('ignored');
    expect(applyPaddleEvent({ event_type: 'subscription.updated', data: { id: 'sub_x' } })).toBe(
      'ignored',
    );
    expect(db.prepare('SELECT COUNT(*) AS n FROM billing_subscriptions').get()).toEqual({ n: 0 });
  });
});

describe('resolveBillingStatus + entitlement', () => {
  beforeEach(resetBillingTables);

  test('entitled statuses: active, trialing, past_due; locked: paused, canceled, none, unknown', () => {
    expect(isEntitledStatus('active')).toBe(true);
    expect(isEntitledStatus('trialing')).toBe(true);
    expect(isEntitledStatus('past_due')).toBe(true);
    expect(isEntitledStatus('paused')).toBe(false);
    expect(isEntitledStatus('canceled')).toBe(false);
    expect(isEntitledStatus(null)).toBe(false);
    expect(isEntitledStatus('some_future_status')).toBe(false);
  });

  test('matches by tenant id from custom_data', () => {
    applyPaddleEvent(subscriptionEvent({ lectorUserId: 'u1' }));
    expect(resolveBillingStatus('u1', null)).toBe('active');
    expect(resolveBillingStatus('u2', null)).toBe(null);
  });

  test('matches by customer email, case-insensitively', () => {
    applyPaddleEvent(customerEvent({ id: 'ctm_9', email: 'buyer@example.com' }));
    applyPaddleEvent(subscriptionEvent({ customerId: 'ctm_9' }));
    expect(resolveBillingStatus('whoever', 'Buyer@Example.COM')).toBe('active');
    expect(resolveBillingStatus('whoever', 'other@example.com')).toBe(null);
    expect(resolveBillingStatus('whoever', null)).toBe(null);
  });

  test('the most entitled of several subscriptions wins (canceled + resubscribed)', () => {
    applyPaddleEvent(subscriptionEvent({ id: 'sub_old', status: 'canceled', lectorUserId: 'u1' }));
    applyPaddleEvent(subscriptionEvent({ id: 'sub_new', status: 'active', lectorUserId: 'u1' }));
    expect(resolveBillingStatus('u1', null)).toBe('active');
  });
});

describe('billing middleware', () => {
  beforeEach(resetBillingTables);

  const emails: Record<string, string> = { u1: 'U1@Example.com', boss: 'boss@lector.dev' };

  const CUTOFF = Date.UTC(2026, 11, 1);
  const createdAt: Record<string, number> = { u1: CUTOFF - 1, u2: CUTOFF + 1 };

  function buildApp(
    enforced = true,
    freeTierEnabled = false,
    freeTierCutoffMs: number | null = null,
  ) {
    const app = new Hono();
    // Stand-in for the session middleware's tenant resolution.
    app.use('/api/*', async (c, next) => {
      const user = c.req.header('X-Test-User');
      if (user) c.set('userId', user);
      return next();
    });
    app.use(
      '/api/*',
      makeBillingMiddleware({
        enforced,
        freeTierEnabled,
        freeTierCutoffMs,
        resolveCreatedAtMs: (id) => createdAt[id] ?? null,
        exemptEmails: new Set(['boss@lector.dev']),
        resolveEmail: (id) => emails[id] ?? null,
      }),
    );
    app.get('/api/collections', (c) => c.json({ ok: true }));
    app.post('/api/chat', (c) => c.json({ ok: true }));
    app.get('/api/data', (c) => c.json({ ok: true }));
    app.post('/api/data', (c) => c.json({ ok: true }));
    app.post('/api/import', (c) => c.json({ ok: true }));
    app.post('/api/starter', (c) => c.json({ ok: true }));
    app.post('/api/vocab', (c) => c.json({ ok: true }));
    app.get('/api/anki/queue', (c) => c.json({ ok: true }));
    app.put('/api/byok', (c) => c.json({ ok: true }));
    app.get('/api/auth/session', (c) => c.json({ ok: true }));
    app.get('/api/billing/status', (c) => c.json({ ok: true }));
    app.post('/api/billing/webhook', (c) => c.json({ ok: true }));
    return app;
  }

  const asUser = (user: string) => ({ headers: { 'X-Test-User': user } });

  test('a Free cutoff lets an earlier account in and locks a later account', async () => {
    const app = buildApp(true, true, CUTOFF);
    const early = await app.request('/api/collections', { headers: { 'X-Test-User': 'u1' } });
    expect(early.status).toBe(200);

    const late = await app.request('/api/collections', { headers: { 'X-Test-User': 'u2' } });
    expect(late.status).toBe(402);
    expect(await late.json()).toEqual({ error: 'subscription_required', status: 'none' });

    const takeout = await app.request('/api/data', { headers: { 'X-Test-User': 'u2' } });
    expect(takeout.status).toBe(200);

    applyPaddleEvent(subscriptionEvent({ status: 'trialing', lectorUserId: 'u2' }));
    const trialing = await app.request('/api/collections', { headers: { 'X-Test-User': 'u2' } });
    expect(trialing.status).toBe(200);
  });

  test('no-op when not enforced', async () => {
    const app = buildApp(false);
    const res = await app.request('/api/collections');
    expect(res.status).toBe(200);
  });

  test('locks an account with no subscription: 402 subscription_required', async () => {
    const app = buildApp();
    const res = await app.request('/api/collections', asUser('u1'));
    expect(res.status).toBe(402);
    expect(await res.json()).toEqual({ error: 'subscription_required', status: 'none' });
  });

  test('Free passes authenticated reading, import, vocab, and Anki paths without Paddle', async () => {
    const app = buildApp(true, true);
    for (const [path, method] of [
      ['/api/collections', 'GET'],
      ['/api/import', 'POST'],
      ['/api/starter', 'POST'],
      ['/api/vocab', 'POST'],
      ['/api/anki/queue', 'GET'],
      ['/api/byok', 'PUT'],
      ['/api/data', 'GET'],
    ] as const) {
      const res = await app.request(path, { method, ...asUser('u1') });
      expect(res.status).toBe(200);
    }
  });

  test('locks paused and canceled subscriptions, reporting the status', async () => {
    const app = buildApp();
    applyPaddleEvent(subscriptionEvent({ status: 'paused', lectorUserId: 'u1' }));
    const res = await app.request('/api/chat', { method: 'POST', ...asUser('u1') });
    expect(res.status).toBe(402);
    expect(await res.json()).toEqual({ error: 'subscription_required', status: 'paused' });
  });

  test('passes an active subscription matched by tenant', async () => {
    const app = buildApp();
    applyPaddleEvent(subscriptionEvent({ lectorUserId: 'u1' }));
    const res = await app.request('/api/collections', asUser('u1'));
    expect(res.status).toBe(200);
  });

  test('passes an active subscription matched by account email', async () => {
    const app = buildApp();
    applyPaddleEvent(customerEvent({ email: 'u1@example.com' }));
    applyPaddleEvent(subscriptionEvent({ customerId: 'ctm_1' }));
    const res = await app.request('/api/collections', asUser('u1'));
    expect(res.status).toBe(200);
  });

  test('past_due (dunning grace) keeps access', async () => {
    const app = buildApp();
    applyPaddleEvent(subscriptionEvent({ status: 'past_due', lectorUserId: 'u1' }));
    const res = await app.request('/api/collections', asUser('u1'));
    expect(res.status).toBe(200);
  });

  test('exempt emails bypass the gate entirely', async () => {
    const app = buildApp();
    const res = await app.request('/api/collections', asUser('boss'));
    expect(res.status).toBe(200);
  });

  test('a comped account (DB billing-exempt flag) bypasses the gate (#221)', async () => {
    const app = new Hono();
    app.use('/api/*', async (c, next) => {
      const user = c.req.header('X-Test-User');
      if (user) c.set('userId', user);
      return next();
    });
    app.use(
      '/api/*',
      makeBillingMiddleware({
        enforced: true,
        freeTierEnabled: false,
        exemptEmails: new Set(),
        resolveEmail: (id) => emails[id] ?? null,
        // u1 has no subscription and is not an exempt email, but is comped.
        isBillingExempt: (id) => id === 'u1',
      }),
    );
    app.get('/api/collections', (c) => c.json({ ok: true }));

    expect((await app.request('/api/collections', asUser('u1'))).status).toBe(200);
    // A different, non-comped account with no subscription still 402s.
    expect((await app.request('/api/collections', asUser('boss'))).status).toBe(402);
  });

  test('locked accounts keep data takeout (GET /api/data) but not import', async () => {
    const app = buildApp();
    const exportRes = await app.request('/api/data', asUser('u1'));
    expect(exportRes.status).toBe(200);
    const importRes = await app.request('/api/data', { method: 'POST', ...asUser('u1') });
    expect(importRes.status).toBe(402);
  });

  test('auth and billing endpoints stay reachable for locked accounts', async () => {
    const app = buildApp();
    expect((await app.request('/api/auth/session')).status).toBe(200);
    expect((await app.request('/api/billing/status', asUser('u1'))).status).toBe(200);
    expect((await app.request('/api/billing/webhook', { method: 'POST' })).status).toBe(200);
  });

  test('fails closed on a gated path with no resolved tenant (wiring bug)', async () => {
    const app = buildApp();
    const res = await app.request('/api/collections');
    expect(res.status).toBe(401);
  });
});

describe('signupOffer', () => {
  const base = {
    enforced: true,
    freeTierEnabled: false,
    freeTierCutoffMs: null as number | null,
    prices: [
      { id: 'pri_monthly', plan: 'cloud' as const, cycle: 'month' as const },
      { id: 'pri_annual', plan: 'cloud' as const, cycle: 'year' as const },
    ],
    trialPrices: [{ id: 'pri_trial', plan: 'cloud' as const, cycle: 'month' as const }],
    trialOfferEnabled: true,
  };
  const NOW = Date.parse('2026-12-18T00:00:00Z');

  test('no billing: a new account is not paid', () => {
    expect(signupOffer({ ...base, enforced: false }, NOW)).toEqual({ paid: false, trial: false });
  });

  test('billing with no Free: paid, with the trial', () => {
    expect(signupOffer(base, NOW)).toEqual({ paid: true, trial: true });
  });

  test('Free with no cutoff: not paid', () => {
    expect(signupOffer({ ...base, freeTierEnabled: true }, NOW)).toEqual({
      paid: false,
      trial: false,
    });
  });

  test('Free with a cutoff: not paid before it, paid from it', () => {
    const cfg = { ...base, freeTierEnabled: true, freeTierCutoffMs: NOW };
    expect(signupOffer(cfg, NOW - 1)).toEqual({ paid: false, trial: false });
    expect(signupOffer(cfg, NOW)).toEqual({ paid: true, trial: true });
  });

  test('no trial price, or the offer off: paid, with no trial', () => {
    expect(signupOffer({ ...base, trialPrices: [] }, NOW)).toEqual({ paid: true, trial: false });
    expect(signupOffer({ ...base, trialOfferEnabled: false }, NOW)).toEqual({
      paid: true,
      trial: false,
    });
  });
});

describe('billing routes', () => {
  beforeEach(resetBillingTables);

  const enforcedCfg: typeof billingConfig = {
    mode: 'paddle',
    enforced: true,
    freeTierEnabled: false,
    freeTierCutoffMs: null,
    webhookSecret: SECRET,
    apiKey: 'pdl_test_key',
    environment: 'production',
    prices: [{ id: 'pri_monthly', plan: 'cloud', cycle: 'month' }],
    trialPrices: [],
    trialOfferEnabled: true,
    exemptEmails: new Set<string>(),
    discountCodes: new Map<string, string>(),
  };

  const couponCfg: typeof billingConfig = {
    ...enforcedCfg,
    discountCodes: new Map([['PRODUCTHUNT', 'dsc_01k_producthunt']]),
  };

  test('GET /offer answers without a session and returns no account data', async () => {
    const app = new Hono();
    app.route(
      '/api/billing',
      makeBillingRoutes(enforcedCfg, () => null),
    );
    const res = await app.request('/api/billing/offer');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ paid: true, trial: false });
  });

  const managedCfg: typeof billingConfig = {
    ...enforcedCfg,
    prices: [
      { id: 'pri_cloud_month', plan: 'cloud', cycle: 'month' },
      { id: 'pri_cloud_year', plan: 'cloud', cycle: 'year' },
      { id: 'pri_plus_month', plan: 'plus', cycle: 'month' },
      { id: 'pri_plus_year', plan: 'plus', cycle: 'year' },
    ],
  };

  function operations(overrides: Partial<PaddleBillingOperations> = {}): PaddleBillingOperations {
    return {
      createPortalSession: async () => {
        throw new Error('unexpected portal call');
      },
      previewSubscriptionChange: async () => {
        throw new Error('unexpected preview call');
      },
      applySubscriptionChange: async () => {
        throw new Error('unexpected change call');
      },
      ...overrides,
    };
  }

  function buildApp(
    cfg: typeof billingConfig,
    email: string | null = 'local@example.com',
    createTransaction?: CreateTransaction,
    billingOperations?: PaddleBillingOperations,
  ) {
    const app = new Hono();
    app.route(
      '/api/billing',
      makeBillingRoutes(
        cfg,
        () => email,
        createTransaction,
        undefined,
        undefined,
        billingOperations,
      ),
    );
    return app;
  }

  function postWebhook(app: Hono, body: string, header?: string) {
    return app.request('/api/billing/webhook', {
      method: 'POST',
      body,
      headers: header ? { 'Paddle-Signature': header } : {},
    });
  }

  test('status reports enforced:false with billing off', async () => {
    const app = buildApp(billingConfig);
    const res = await app.request('/api/billing/status');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      enforced: false,
      accessAllowed: true,
      subscriptionActive: false,
      freeTierEnabled: false,
      suspended: false,
      status: 'none',
      exempt: false,
      checkout: { prices: [], trialPlans: [] },
      management: { customerPortal: false, subscription: null },
    });
  });

  test('entitlements reports split translation usage and explicit UTC periods', async () => {
    const app = buildApp(billingConfig);
    const body = (await (await app.request('/api/billing/entitlements')).json()) as {
      usage: Record<string, number>;
      periods: { day: string; month: string };
    };
    expect(body.usage).toMatchObject({
      wordGlossesPerMonth: 0,
      phraseTranslationsPerDay: 0,
      contextTranslationsPerDay: 0,
    });
    expect(body.periods.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(body.periods.month).toMatch(/^\d{4}-\d{2}$/);
  });

  test('status reports a locked account with its plan prices', async () => {
    const app = buildApp(enforcedCfg);
    const res = await app.request('/api/billing/status');
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.enforced).toBe(true);
    expect(body.accessAllowed).toBe(false);
    expect(body.subscriptionActive).toBe(false);
    expect(body.freeTierEnabled).toBe(false);
    expect(body.suspended).toBe(false);
    expect(body.status).toBe('none');
    expect(body.checkout).toEqual({
      prices: [{ id: 'pri_monthly', plan: 'cloud', cycle: 'month' }],
      trialPlans: [],
    });
    expect(body.management).toEqual({ customerPortal: false, subscription: null });
  });

  test('status flips subscriptionActive once a webhook lands for the account email', async () => {
    const app = buildApp(enforcedCfg);
    const evtC = JSON.stringify(customerEvent({ email: 'local@example.com' }));
    const evtS = JSON.stringify(subscriptionEvent({}));
    // Live signatures: default `now` inside the route, so sign with real time.
    const realNow = Math.floor(Date.now() / 1000);
    expect((await postWebhook(app, evtC, sign(evtC, realNow))).status).toBe(200);
    expect((await postWebhook(app, evtS, sign(evtS, realNow))).status).toBe(200);

    const res = await app.request('/api/billing/status');
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.accessAllowed).toBe(true);
    expect(body.subscriptionActive).toBe(true);
    expect(body.status).toBe('active');
    expect(body.management).toEqual({
      customerPortal: true,
      subscription: {
        plan: 'cloud',
        cycle: 'month',
        canChange: true,
        trialEndsAt: null,
        renews: true,
      },
    });
  });

  describe('Free cutoff', () => {
    const CUTOFF = Date.UTC(2026, 11, 1);
    const cutoffCfg: typeof billingConfig = {
      ...enforcedCfg,
      freeTierEnabled: true,
      freeTierCutoffMs: CUTOFF,
    };

    function appFor(createdAtMs: number) {
      const app = new Hono();
      app.route(
        '/api/billing',
        makeBillingRoutes(
          cutoffCfg,
          () => 'local@example.com',
          undefined,
          undefined,
          undefined,
          operations(),
          () => createdAtMs,
        ),
      );
      return app;
    }

    test('status keeps Free for an account from before the cutoff', async () => {
      const res = await appFor(CUTOFF - 1).request('/api/billing/status');
      expect(await res.json()).toMatchObject({
        accessAllowed: true,
        subscriptionActive: false,
        freeTierEnabled: true,
      });
    });

    test('status locks an account from after the cutoff', async () => {
      const res = await appFor(CUTOFF + 1).request('/api/billing/status');
      expect(await res.json()).toMatchObject({
        accessAllowed: false,
        subscriptionActive: false,
        freeTierEnabled: false,
      });
    });
  });

  describe('paid trial', () => {
    const trialCfg: typeof billingConfig = {
      ...managedCfg,
      trialPrices: [
        { id: 'pri_cloud_trial', plan: 'cloud', cycle: 'month' },
        { id: 'pri_plus_trial', plan: 'plus', cycle: 'month' },
      ],
    };

    function checkoutApp(calls: string[]) {
      return buildApp(trialCfg, 'local@example.com', async (args) => {
        calls.push(args.priceId);
        return { id: 'txn_trial', checkoutUrl: null };
      });
    }

    function checkout(app: Hono, priceId: string) {
      return app.request('/api/billing/checkout', {
        method: 'POST',
        body: JSON.stringify({ priceId }),
        headers: { 'Content-Type': 'application/json' },
      });
    }

    test('status offers the trial to an account with no subscription', async () => {
      const res = await buildApp(trialCfg).request('/api/billing/status');
      const body = (await res.json()) as { checkout: { prices: unknown[]; trialPlans: string[] } };
      expect(body.checkout.trialPlans).toEqual(['cloud', 'plus']);
      expect(body.checkout.prices).toEqual(managedCfg.prices);
    });

    test('checkout bills the trial price for a first monthly subscription', async () => {
      const calls: string[] = [];
      const res = await checkout(checkoutApp(calls), 'pri_plus_month');
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ txnId: 'txn_trial', discount: 'none', trial: true });
      expect(calls).toEqual(['pri_plus_trial']);
    });

    test('checkout keeps the annual price, because the trial is monthly only', async () => {
      const calls: string[] = [];
      const res = await checkout(checkoutApp(calls), 'pri_cloud_year');
      expect(await res.json()).toMatchObject({ trial: false });
      expect(calls).toEqual(['pri_cloud_year']);
    });

    test('the browser cannot name a trial price', async () => {
      const calls: string[] = [];
      const res = await checkout(checkoutApp(calls), 'pri_cloud_trial');
      expect(res.status).toBe(400);
      expect(calls).toEqual([]);
    });

    test('a canceled subscriber gets no second trial', async () => {
      applyPaddleEvent(
        subscriptionEvent({
          status: 'canceled',
          lectorUserId: 'local',
          priceId: 'pri_cloud_trial',
        }),
      );
      const calls: string[] = [];
      const app = checkoutApp(calls);

      const status = (await (await app.request('/api/billing/status')).json()) as {
        checkout: { trialPlans: string[] };
      };
      expect(status.checkout.trialPlans).toEqual([]);

      const res = await checkout(app, 'pri_cloud_month');
      expect(await res.json()).toMatchObject({ trial: false });
      expect(calls).toEqual(['pri_cloud_month']);
    });

    test('status reports the plan and the end of the trial while trialing', async () => {
      applyPaddleEvent(
        subscriptionEvent({
          status: 'trialing',
          lectorUserId: 'local',
          priceId: 'pri_plus_trial',
          periodEnd: '2026-12-18T09:00:00Z',
        }),
      );
      const body = (await (await buildApp(trialCfg).request('/api/billing/status')).json()) as {
        accessAllowed: boolean;
        subscriptionActive: boolean;
        management: unknown;
      };
      expect(body.accessAllowed).toBe(true);
      expect(body.subscriptionActive).toBe(true);
      expect(body.management).toEqual({
        customerPortal: true,
        subscription: {
          plan: 'plus',
          cycle: 'month',
          canChange: false,
          trialEndsAt: '2026-12-18T09:00:00Z',
          renews: true,
        },
      });
    });

    test('status says that a trial with a scheduled cancel does not renew', async () => {
      applyPaddleEvent(
        subscriptionEvent({
          status: 'trialing',
          lectorUserId: 'local',
          priceId: 'pri_cloud_trial',
          periodEnd: '2026-12-18T09:00:00Z',
          scheduledAction: 'cancel',
        }),
      );
      const body = (await (await buildApp(trialCfg).request('/api/billing/status')).json()) as {
        management: { subscription: { trialEndsAt: string | null; renews: boolean } };
      };
      expect(body.management.subscription.trialEndsAt).toBe('2026-12-18T09:00:00Z');
      expect(body.management.subscription.renews).toBe(false);
    });

    test('a later event without a scheduled change clears the stored one', async () => {
      applyPaddleEvent(
        subscriptionEvent({
          status: 'trialing',
          lectorUserId: 'local',
          priceId: 'pri_cloud_trial',
          scheduledAction: 'cancel',
        }),
      );
      applyPaddleEvent(
        subscriptionEvent({
          status: 'trialing',
          lectorUserId: 'local',
          priceId: 'pri_cloud_trial',
          occurredAt: '2026-07-09T00:00:00Z',
        }),
      );
      const body = (await (await buildApp(trialCfg).request('/api/billing/status')).json()) as {
        management: { subscription: { renews: boolean } };
      };
      expect(body.management.subscription.renews).toBe(true);
    });

    test('status reports no trial end for a trial on a standard price', async () => {
      applyPaddleEvent(
        subscriptionEvent({
          status: 'trialing',
          lectorUserId: 'local',
          priceId: 'pri_cloud_month',
          periodEnd: '2026-12-18T09:00:00Z',
        }),
      );
      const body = (await (await buildApp(trialCfg).request('/api/billing/status')).json()) as {
        management: { subscription: { trialEndsAt: string | null } };
      };
      expect(body.management.subscription.trialEndsAt).toBeNull();
    });

    test('with the offer off, a trial subscriber keeps the plan and checkout bills the standard price', async () => {
      const offCfg = { ...trialCfg, trialOfferEnabled: false };
      const calls: string[] = [];
      const app = buildApp(offCfg, 'local@example.com', async (args) => {
        calls.push(args.priceId);
        return { id: 'txn_std', checkoutUrl: null };
      });
      const offered = (await (await app.request('/api/billing/status')).json()) as {
        checkout: { trialPlans: string[] };
      };
      expect(offered.checkout.trialPlans).toEqual([]);
      const res = await checkout(app, 'pri_plus_month');
      expect(await res.json()).toMatchObject({ trial: false });
      expect(calls).toEqual(['pri_plus_month']);

      applyPaddleEvent(
        subscriptionEvent({ status: 'active', lectorUserId: 'local', priceId: 'pri_plus_trial' }),
      );
      const body = (await (await app.request('/api/billing/status')).json()) as {
        management: { subscription: { plan: string } };
      };
      expect(body.management.subscription.plan).toBe('plus');
    });

    test('after the trial, the standard price of the same plan is already current', async () => {
      applyPaddleEvent(
        subscriptionEvent({ status: 'active', lectorUserId: 'local', priceId: 'pri_cloud_trial' }),
      );
      const app = buildApp(trialCfg, 'local@example.com', undefined, operations());
      const res = await app.request('/api/billing/change/preview', {
        method: 'POST',
        body: JSON.stringify({ priceId: 'pri_cloud_month' }),
        headers: { 'Content-Type': 'application/json' },
      });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: 'plan_already_current' });
    });

    test('after the trial, a plan change manages the trial price id', async () => {
      applyPaddleEvent(
        subscriptionEvent({ status: 'active', lectorUserId: 'local', priceId: 'pri_cloud_trial' }),
      );
      const managed: string[][] = [];
      const app = buildApp(
        trialCfg,
        'local@example.com',
        undefined,
        operations({
          applySubscriptionChange: async (args) => {
            managed.push([...args.managedPriceIds]);
          },
        }),
      );
      const res = await app.request('/api/billing/change', {
        method: 'POST',
        body: JSON.stringify({ priceId: 'pri_plus_month' }),
        headers: { 'Content-Type': 'application/json' },
      });
      expect(res.status).toBe(202);
      expect(managed[0]).toContain('pri_cloud_trial');
    });
  });

  test('status honours exempt emails', async () => {
    const app = buildApp({ ...enforcedCfg, exemptEmails: new Set(['local@example.com']) });
    const res = await app.request('/api/billing/status');
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.accessAllowed).toBe(true);
    expect(body.subscriptionActive).toBe(false);
    expect(body.exempt).toBe(true);
  });

  test('Free separates account access from Paddle subscription activation', async () => {
    const app = buildApp({ ...enforcedCfg, freeTierEnabled: true });
    const res = await app.request('/api/billing/status');
    expect(await res.json()).toMatchObject({
      enforced: true,
      accessAllowed: true,
      subscriptionActive: false,
      freeTierEnabled: true,
      suspended: false,
      status: 'none',
    });
  });

  test('suspension wins over Free account access', async () => {
    const app = new Hono();
    app.route(
      '/api/billing',
      makeBillingRoutes(
        { ...enforcedCfg, freeTierEnabled: true },
        () => 'local@example.com',
        undefined,
        undefined,
        () => true,
      ),
    );
    const res = await app.request('/api/billing/status');
    expect(await res.json()).toMatchObject({
      accessAllowed: false,
      subscriptionActive: false,
      freeTierEnabled: true,
      suspended: true,
    });
  });

  test('webhook rejects bad signatures and malformed bodies', async () => {
    const app = buildApp(enforcedCfg);
    const evt = JSON.stringify(subscriptionEvent({}));
    const realNow = Math.floor(Date.now() / 1000);

    expect((await postWebhook(app, evt)).status).toBe(401);
    expect((await postWebhook(app, evt, 'ts=1;h1=deadbeef')).status).toBe(401);
    expect((await postWebhook(app, evt, sign(evt, realNow, 'wrong'))).status).toBe(401);
    // Valid signature over junk JSON → 400.
    expect((await postWebhook(app, 'not json', sign('not json', realNow))).status).toBe(400);
    expect(db.prepare('SELECT COUNT(*) AS n FROM billing_subscriptions').get()).toEqual({ n: 0 });
  });

  test('webhook returns 413 before signature processing or database writes', async () => {
    const app = buildApp(enforcedCfg);
    const body = JSON.stringify({
      ...subscriptionEvent({ lectorUserId: 'local' }),
      padding: 'x'.repeat(1024 * 1024),
    });
    const realNow = Math.floor(Date.now() / 1000);

    // The signature is valid, so without the pre-parse limit this would reach
    // applyPaddleEvent and create a subscription row.
    const response = await postWebhook(app, body, sign(body, realNow));

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: 'Webhook payload is too large' });
    expect(db.prepare('SELECT COUNT(*) AS n FROM billing_subscriptions').get()).toEqual({ n: 0 });
  });

  test('webhook 404s when billing is off', async () => {
    const app = buildApp(billingConfig);
    const evt = JSON.stringify(subscriptionEvent({}));
    expect((await postWebhook(app, evt, sign(evt))).status).toBe(404);
  });

  test('checkout creates a transaction for a known price and returns its id', async () => {
    const calls: Array<{
      priceId: string;
      userId: string;
      customerId: string | null;
      discountId?: string | null;
    }> = [];
    const app = buildApp(enforcedCfg, 'local@example.com', async (args) => {
      calls.push(args);
      return { id: 'txn_stub_1', checkoutUrl: null };
    });
    const res = await app.request('/api/billing/checkout', {
      method: 'POST',
      body: JSON.stringify({ priceId: 'pri_monthly' }),
      headers: { 'Content-Type': 'application/json' },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ txnId: 'txn_stub_1', discount: 'none', trial: false });
    // Tenant stamped server-side; no prior customer for this email yet.
    expect(calls).toEqual([
      { priceId: 'pri_monthly', userId: 'local', customerId: null, discountId: null },
    ]);
  });

  test('checkout resolves a configured code word to its Paddle discount id', async () => {
    let seen: string | null | undefined = 'unset';
    const app = buildApp(couponCfg, 'local@example.com', async (args) => {
      seen = args.discountId;
      return { id: 'txn_promo', checkoutUrl: null };
    });
    const res = await app.request('/api/billing/checkout', {
      method: 'POST',
      // Lower case on purpose: a marketing link should not have to shout.
      body: JSON.stringify({ priceId: 'pri_monthly', promo: 'producthunt' }),
      headers: { 'Content-Type': 'application/json' },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ txnId: 'txn_promo', discount: 'applied', trial: false });
    expect(seen).toBe('dsc_01k_producthunt');
  });

  test('checkout reports an unknown code without failing the transaction', async () => {
    let seen: string | null | undefined = 'unset';
    const app = buildApp(couponCfg, 'local@example.com', async (args) => {
      seen = args.discountId;
      return { id: 'txn_full_price', checkoutUrl: null };
    });
    const res = await app.request('/api/billing/checkout', {
      method: 'POST',
      body: JSON.stringify({ priceId: 'pri_monthly', promo: 'EXPIRED2024' }),
      headers: { 'Content-Type': 'application/json' },
    });
    // 200, not 4xx: a mistyped coupon must not strand a reader who wants to pay.
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      txnId: 'txn_full_price',
      discount: 'unknown',
      trial: false,
    });
    expect(seen).toBeNull();
  });

  test('checkout never forwards a Paddle discount id supplied by the browser', async () => {
    let seen: string | null | undefined = 'unset';
    const app = buildApp(couponCfg, 'local@example.com', async (args) => {
      seen = args.discountId;
      return { id: 'txn_injected', checkoutUrl: null };
    });
    const res = await app.request('/api/billing/checkout', {
      method: 'POST',
      body: JSON.stringify({ priceId: 'pri_monthly', promo: 'dsc_01k_producthunt' }),
      headers: { 'Content-Type': 'application/json' },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ txnId: 'txn_injected', discount: 'unknown', trial: false });
    expect(seen).toBeNull();
  });

  test('checkout treats a blank or non-string code as no code at all', async () => {
    const outcomes: string[] = [];
    const app = buildApp(couponCfg, 'local@example.com', async () => ({
      id: 'txn_blank',
      checkoutUrl: null,
    }));
    for (const promo of ['', '   ', null]) {
      const res = await app.request('/api/billing/checkout', {
        method: 'POST',
        body: JSON.stringify({ priceId: 'pri_monthly', promo }),
        headers: { 'Content-Type': 'application/json' },
      });
      outcomes.push((await res.json()).discount);
    }
    expect(outcomes).toEqual(['none', 'none', 'none']);
  });

  test('checkout reports unknown when the deployment has no coupons configured', async () => {
    const app = buildApp(enforcedCfg, 'local@example.com', async () => ({
      id: 'txn_no_coupons',
      checkoutUrl: null,
    }));
    const res = await app.request('/api/billing/checkout', {
      method: 'POST',
      body: JSON.stringify({ priceId: 'pri_monthly', promo: 'PRODUCTHUNT' }),
      headers: { 'Content-Type': 'application/json' },
    });
    expect((await res.json()).discount).toBe('unknown');
  });

  test('checkout prefills a known Paddle customer id for a returning buyer', async () => {
    applyPaddleEvent(customerEvent({ id: 'ctm_ret', email: 'local@example.com' }));
    let seen: string | null = 'unset';
    const app = buildApp(enforcedCfg, 'local@example.com', async (args) => {
      seen = args.customerId;
      return { id: 'txn_stub_2', checkoutUrl: null };
    });
    const res = await app.request('/api/billing/checkout', {
      method: 'POST',
      body: JSON.stringify({ priceId: 'pri_monthly' }),
      headers: { 'Content-Type': 'application/json' },
    });
    expect(res.status).toBe(200);
    expect(seen).toBe('ctm_ret');
  });

  test('checkout rejects an already-entitled subscription before calling Paddle', async () => {
    applyPaddleEvent(subscriptionEvent({ lectorUserId: 'local' }));
    let called = false;
    const app = buildApp(enforcedCfg, 'local@example.com', async () => {
      called = true;
      return { id: 'txn_duplicate', checkoutUrl: null };
    });
    const res = await app.request('/api/billing/checkout', {
      method: 'POST',
      body: JSON.stringify({ priceId: 'pri_monthly' }),
      headers: { 'Content-Type': 'application/json' },
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'subscription_already_active' });
    expect(called).toBe(false);
  });

  test('checkout rejects an unknown price without calling Paddle', async () => {
    let called = false;
    const app = buildApp(enforcedCfg, 'local@example.com', async () => {
      called = true;
      return { id: 'txn_x', checkoutUrl: null };
    });
    const res = await app.request('/api/billing/checkout', {
      method: 'POST',
      body: JSON.stringify({ priceId: 'pri_not_ours' }),
      headers: { 'Content-Type': 'application/json' },
    });
    expect(res.status).toBe(400);
    expect(called).toBe(false);
  });

  test('checkout 502s when Paddle creation fails; nothing is charged', async () => {
    const app = buildApp(enforcedCfg, 'local@example.com', async () => {
      throw new Error('paddle down');
    });
    const res = await app.request('/api/billing/checkout', {
      method: 'POST',
      body: JSON.stringify({ priceId: 'pri_monthly' }),
      headers: { 'Content-Type': 'application/json' },
    });
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe('checkout_unavailable');
  });

  test('checkout 404s when billing is off', async () => {
    const app = buildApp(billingConfig);
    const res = await app.request('/api/billing/checkout', {
      method: 'POST',
      body: JSON.stringify({ priceId: 'pri_monthly' }),
      headers: { 'Content-Type': 'application/json' },
    });
    expect(res.status).toBe(404);
  });

  test('portal session uses only mirrored customer and subscription ids', async () => {
    applyPaddleEvent(customerEvent({ id: 'ctm_portal', email: 'local@example.com' }));
    applyPaddleEvent(
      subscriptionEvent({
        id: 'sub_portal',
        customerId: 'ctm_portal',
        lectorUserId: 'local',
        priceId: 'pri_cloud_month',
      }),
    );
    const calls: Array<{ customerId: string; subscriptionIds: readonly string[] }> = [];
    const app = buildApp(
      managedCfg,
      'local@example.com',
      undefined,
      operations({
        createPortalSession: async (args) => {
          calls.push(args);
          return 'https://customer-portal.paddle.com/session?token=secret';
        },
      }),
    );

    const response = await app.request('/api/billing/portal', { method: 'POST' });
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({
      url: 'https://customer-portal.paddle.com/session?token=secret',
    });
    expect(calls).toEqual([{ customerId: 'ctm_portal', subscriptionIds: ['sub_portal'] }]);
  });

  test('portal and plan changes reject accounts without one manageable subscription', async () => {
    let called = false;
    const app = buildApp(
      managedCfg,
      'local@example.com',
      undefined,
      operations({
        createPortalSession: async () => {
          called = true;
          return 'https://customer-portal.paddle.com/session';
        },
        previewSubscriptionChange: async () => {
          called = true;
          return { immediateCharge: null, nextCharge: null, recurringCharge: null };
        },
      }),
    );
    expect((await app.request('/api/billing/portal', { method: 'POST' })).status).toBe(409);
    const preview = await app.request('/api/billing/change/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priceId: 'pri_plus_month' }),
    });
    expect(preview.status).toBe(409);
    expect(await preview.json()).toEqual({ error: 'subscription_not_active' });
    expect(called).toBe(false);
  });

  test('previews an allowlisted upgrade with Paddle-computed totals', async () => {
    applyPaddleEvent(
      subscriptionEvent({
        id: 'sub_change',
        customerId: 'ctm_change',
        lectorUserId: 'local',
        priceId: 'pri_cloud_month',
      }),
    );
    const calls: Parameters<PaddleBillingOperations['previewSubscriptionChange']>[0][] = [];
    const app = buildApp(
      managedCfg,
      'local@example.com',
      undefined,
      operations({
        previewSubscriptionChange: async (args) => {
          calls.push(args);
          return {
            immediateCharge: { amount: '325', currencyCode: 'USD' },
            nextCharge: null,
            recurringCharge: { amount: '1200', currencyCode: 'USD' },
          };
        },
      }),
    );
    const response = await app.request('/api/billing/change/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priceId: 'pri_plus_month' }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      target: { id: 'pri_plus_month', plan: 'plus', cycle: 'month' },
      prorationBillingMode: 'prorated_immediately',
      immediateCharge: { amount: '325', currencyCode: 'USD' },
      nextCharge: null,
      recurringCharge: { amount: '1200', currencyCode: 'USD' },
    });
    expect(calls).toEqual([
      {
        subscriptionId: 'sub_change',
        targetPriceId: 'pri_plus_month',
        managedPriceIds: managedCfg.prices.map((price) => price.id),
        prorationBillingMode: 'prorated_immediately',
      },
    ]);
  });

  test('same-cycle downgrade defers proration and past-due changes stay in the portal', async () => {
    applyPaddleEvent(
      subscriptionEvent({
        id: 'sub_change',
        status: 'active',
        lectorUserId: 'local',
        priceId: 'pri_plus_month',
      }),
    );
    let mode = '';
    const app = buildApp(
      managedCfg,
      'local@example.com',
      undefined,
      operations({
        previewSubscriptionChange: async (args) => {
          mode = args.prorationBillingMode;
          return { immediateCharge: null, nextCharge: null, recurringCharge: null };
        },
      }),
    );
    const downgrade = await app.request('/api/billing/change/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priceId: 'pri_cloud_month' }),
    });
    expect(downgrade.status).toBe(200);
    expect(mode).toBe('prorated_next_billing_period');

    applyPaddleEvent(
      subscriptionEvent({
        id: 'sub_change',
        status: 'past_due',
        lectorUserId: 'local',
        priceId: 'pri_plus_month',
        occurredAt: '2026-07-08T00:00:01Z',
      }),
    );
    const pastDue = await app.request('/api/billing/change/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priceId: 'pri_cloud_month' }),
    });
    expect(pastDue.status).toBe(409);
    expect(await pastDue.json()).toEqual({ error: 'subscription_past_due' });
  });

  test('applies a confirmed target but waits for the webhook to change local entitlement', async () => {
    applyPaddleEvent(
      subscriptionEvent({
        id: 'sub_apply',
        customerId: 'ctm_apply',
        lectorUserId: 'local',
        priceId: 'pri_cloud_month',
      }),
    );
    const calls: Parameters<PaddleBillingOperations['applySubscriptionChange']>[0][] = [];
    const app = buildApp(
      managedCfg,
      'local@example.com',
      undefined,
      operations({
        applySubscriptionChange: async (args) => {
          calls.push(args);
        },
      }),
    );

    const response = await app.request('/api/billing/change', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priceId: 'pri_plus_year' }),
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({
      accepted: true,
      target: { id: 'pri_plus_year', plan: 'plus', cycle: 'year' },
    });
    expect(calls[0]).toMatchObject({
      subscriptionId: 'sub_apply',
      targetPriceId: 'pri_plus_year',
      prorationBillingMode: 'prorated_immediately',
    });

    // The Paddle API response is not entitlement: the mirror still says Cloud
    // until a newer, signature-authenticated webhook updates the row.
    let status = (await (await app.request('/api/billing/status')).json()) as {
      management: { subscription: { plan: string; cycle: string } };
    };
    expect(status.management.subscription).toMatchObject({ plan: 'cloud', cycle: 'month' });

    applyPaddleEvent(
      subscriptionEvent({
        id: 'sub_apply',
        customerId: 'ctm_apply',
        lectorUserId: 'local',
        priceId: 'pri_plus_year',
        occurredAt: '2026-07-08T00:00:01Z',
      }),
    );
    status = (await (await app.request('/api/billing/status')).json()) as typeof status;
    expect(status.management.subscription).toMatchObject({ plan: 'plus', cycle: 'year' });
  });
});

describe('session middleware carve-out', () => {
  test('the webhook path passes the cloud session gate without a session', async () => {
    const engine = {
      api: { getSession: async () => null },
    } as unknown as AuthEngine;
    const app = new Hono();
    app.use(
      '/api/*',
      makeSessionMiddleware(true, () => engine),
    );
    app.post('/api/billing/webhook', (c) => c.json({ ok: true }));
    app.get('/api/billing/status', (c) => c.json({ ok: true }));
    app.get('/api/collections', (c) => c.json({ ok: true }));

    // No cookies, no Authorization: only the webhook may pass.
    expect((await app.request('/api/billing/webhook', { method: 'POST' })).status).toBe(200);
    expect((await app.request('/api/billing/status')).status).toBe(401);
    expect((await app.request('/api/collections')).status).toBe(401);
  });
});
