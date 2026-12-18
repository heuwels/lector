import '../test-guard';
import { describe, test, expect } from 'bun:test';
import { Hono } from 'hono';
import type { AuthEngine } from '../lib/accounts';
import { makeAccountStatusMiddleware } from '../lib/admin';
import { billingConfig, makeBillingMiddleware } from '../lib/billing';
import { makeSessionMiddleware } from '../lib/session';
import { makeBillingRoutes } from './billing';

// The register page reads the offer before an account exists, so the route
// must pass each cloud gate with no session.
describe('GET /api/billing/offer through the cloud gates', () => {
  const cfg: typeof billingConfig = {
    mode: 'paddle',
    enforced: true,
    freeTierEnabled: false,
    freeTierCutoffMs: null,
    webhookSecret: 'whsec_test',
    apiKey: 'pdl_test_key',
    environment: 'production',
    prices: [{ id: 'pri_monthly', plan: 'cloud', cycle: 'month' }],
    trialPrices: [{ id: 'pri_trial', plan: 'cloud', cycle: 'month' }],
    trialOfferEnabled: true,
    exemptEmails: new Set<string>(),
    discountCodes: new Map<string, string>(),
  };

  function buildGatedApp() {
    const engine = { api: { getSession: async () => null } } as unknown as AuthEngine;
    const gated = new Hono();
    gated.use(
      '/api/*',
      makeSessionMiddleware(true, () => engine),
    );
    gated.use('/api/*', makeAccountStatusMiddleware({ enabled: true, checkSuspended: () => true }));
    gated.use(
      '/api/*',
      makeBillingMiddleware({
        enforced: true,
        freeTierEnabled: false,
        exemptEmails: new Set(),
        resolveEmail: () => null,
      }),
    );
    gated.route(
      '/api/billing',
      makeBillingRoutes(cfg, () => null),
    );
    return gated;
  }

  test('answers with no session', async () => {
    const res = await buildGatedApp().request('/api/billing/offer');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ paid: true, trial: true });
  });

  test('the other billing routes still need a session', async () => {
    const gated = buildGatedApp();
    expect((await gated.request('/api/billing/status')).status).toBe(401);
    expect((await gated.request('/api/billing/offer', { method: 'POST' })).status).toBe(401);
  });
});
