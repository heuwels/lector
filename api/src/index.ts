import { Sentry } from './lib/sentry';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';

import { routeMounts } from './routes/registry';
import { authMiddleware } from './lib/auth';
import { sessionMiddleware } from './lib/session';
import { assertBillingBootable, billingConfig, billingMiddleware } from './lib/billing';
import { accountStatusMiddleware } from './lib/admin';
import { impersonationMiddleware } from './lib/impersonation';
import { getAuthEngine, runAuthMigrations, resolveTrustedOrigins } from './lib/accounts';
import { HTTPException } from 'hono/http-exception';
import { startComplexityQueue } from './lib/complexity-queue';
import { startSimplifyQueue } from './lib/simplify-queue';
import { startClassifyWorker } from './lib/classify-worker';
import { startTranscribeWorker } from './lib/transcribe-worker';
import { startDictWorker } from './lib/dict-worker';
import { startLifecycleEmailWorker } from './lib/lifecycle-email';
import { isByokAvailable } from './lib/byok';
import { defaultRequestBodyLimit } from './lib/request-body-limit';
import { checkStorage } from './db';
// Aliased: this file's Bun.serve export below is also named `config`.
import {
  config as deploymentConfig,
  assertBootableMode,
  isProductionEnvironment,
} from './lib/config';

// Fail-closed deployment-mode guard (#242, re-purposed by #218): cloud proper
// runs built-in accounts & sessions and must never sign them with Better
// Auth's default dev secret — refuse to boot without BETTER_AUTH_SECRET.
// docker-entrypoint.sh enforces the same rule; this covers bare `bun run`
// deployments.
try {
  assertBootableMode(
    deploymentConfig.mode,
    deploymentConfig.cloudGate,
    Boolean(deploymentConfig.authSecret),
  );
  assertBillingBootable(
    billingConfig.mode,
    deploymentConfig.authRequired,
    Boolean(billingConfig.webhookSecret),
    Boolean(billingConfig.apiKey),
    {
      enabled: billingConfig.freeTierEnabled,
      cutoffSet: billingConfig.freeTierCutoffMs !== null,
      production: isProductionEnvironment(process.env.NODE_ENV),
      hasTurnstileSecret: Boolean(process.env.TURNSTILE_SECRET_KEY),
      hasTurnstileSiteKey: Boolean(process.env.TURNSTILE_SITE_KEY),
      hasCheckoutPrice: billingConfig.prices.length > 0,
      hasGoogleTtsApiKey: Boolean(process.env.GOOGLE_CLOUD_API_KEY),
      byokAvailable: isByokAvailable(),
      classifyWorkerEnabled: process.env.CLASSIFY_WORKER === '1',
      classifyLlmUrl: process.env.CLASSIFY_LLM_URL,
      classifyLlmModel: process.env.CLASSIFY_LLM_MODEL,
      llmProvider: process.env.LLM_PROVIDER,
      openAiCompatUrl: process.env.OPENAI_COMPAT_URL,
      hasOpenAiCompatApiKey: Boolean(process.env.OPENAI_COMPAT_API_KEY),
      wordGlossModel: process.env.OPENAI_COMPAT_WORD_GLOSS_MODEL,
      simplePhraseModel: process.env.OPENAI_COMPAT_SIMPLE_PHRASE_MODEL,
      simpleContextModel: process.env.OPENAI_COMPAT_SIMPLE_CONTEXT_MODEL,
    },
  );
} catch (err) {
  console.error(`FATAL: ${(err as Error).message}`);
  process.exit(1);
}
if (deploymentConfig.mode === 'cloud' && deploymentConfig.cloudGate === 'external') {
  console.warn(
    '[lector] cloud mode behind an EXTERNAL gate — app-level auth is delegated. ' +
      'Every request must pass an authenticating gateway (e.g. Cloudflare Access) ' +
      'before reaching this app; built-in accounts (#218) are not mounted.',
  );
}

const app = new Hono();

// ── Distributed tracing: parameterize the auto span's transaction name ───────
app.use('*', async (c, next) => {
  await next();
  // @sentry/bun auto-instruments the served fetch handler: per request it opens an
  // http.server span, continues the inbound sentry-trace/baggage the browser SDK
  // stamps on its cross-origin calls (so the browser's trace and the API work it
  // triggers share ONE trace — see src/instrumentation-client.ts), and isolates
  // the scope. The only thing it gets wrong for a parameterized API is the
  // transaction NAME: it uses the raw path (e.g. /api/vocab/abc,
  // /api/dictionary/<word>), which explodes transaction cardinality and defeats
  // per-route aggregation. Relabel the request's root span with the matched route,
  // now that routing has resolved (c.req.routePath → "/api/vocab/:id"). No-op when
  // tracing is off/unsampled (getActiveSpan → undefined) or the path didn't match
  // a route (routePath stays "/*", e.g. a CORS preflight short-circuited by cors()).
  const active = Sentry.getActiveSpan();
  const routePath = c.req.routePath;
  if (active && routePath && routePath !== '/*') {
    const root = Sentry.getRootSpan(active);
    root.updateName(`${c.req.method} ${routePath}`);
    root.setAttribute('http.route', routePath);
    root.setAttribute('http.response.status_code', c.res.status);
  }
});

// The browser talks to this API directly — the Next.js `/api/*` proxy was
// removed in #188, so the UI (:3000/:3400) and API (:3457) are different
// origins and every client call is cross-origin. CORS is therefore
// load-bearing now (it was dormant while the proxy did server-to-server
// fetches).
//
// Selfhost / external gate: wide-open `*` is deliberate — a Tailnet-only app
// is reached from arbitrary hosts (localhost, Tailnet IPs, hostnames), so the
// allowed origin can't be pinned, and requests carry no credentials (auth is
// bearer-token or the gateway's).
//
// Cloud proper (#218): sessions ride cookies, and `*` is incompatible with
// credentialed requests — pin the trusted browser origins and allow
// credentials. (The canary/prod shape is same-origin path-split — one
// hostname, /api/* → :3457 — so this mostly serves cross-origin dev.)
if (deploymentConfig.authRequired) {
  app.use('*', cors({ origin: resolveTrustedOrigins(), credentials: true }));
} else {
  app.use('*', cors());
}
// Bound every ordinary API body before session/auth/route code can buffer or
// parse it. Restore, EPUB import, and Paddle webhook own stricter/different
// route-level contracts and are exact-path exemptions in the helper.
app.use('/api/*', defaultRequestBodyLimit);
app.use('*', logger());
app.use('/api/*', sessionMiddleware);
app.use('/api/*', authMiddleware);
// Impersonation identity-swap (#320) — after session/PAT (real operator id
// resolved), before the account-status/billing gates so an impersonated
// suspended/lapsed account is experienced exactly as that user sees it. A
// no-op unless cloud proper and an active grant exists for the operator.
app.use('/api/*', impersonationMiddleware);
// Account-status gate (#221) — after session/PAT (tenant resolved), before
// billing. A no-op unless cloud proper; there it locks a manually-suspended
// account to the same escape hatches as a billing lapse (auth/billing/admin/
// data-takeout).
app.use('/api/*', accountStatusMiddleware);
// Billing gate (#224) — after session/PAT so the tenant is resolved. A no-op
// unless LECTOR_BILLING=paddle (cloud proper only, boot-guarded above).
app.use('/api/*', billingMiddleware);

// Built-in accounts (#218): only cloud proper mounts the engine. Selfhost
// keeps its auth-off single-user shape (multi-user self-host is the same
// opt-in: LECTOR_MODE=cloud + BETTER_AUTH_SECRET on your own box); the
// external-gate canary keeps delegating to its gateway.
if (deploymentConfig.authRequired) {
  await runAuthMigrations(getAuthEngine());
  app.on(['POST', 'GET'], '/api/auth/*', (c) => getAuthEngine().handler(c.req.raw));
  console.log('[lector] cloud mode: built-in accounts & sessions active (Better Auth)');
}
if (billingConfig.enforced) {
  console.log('[lector] billing: Paddle subscription gate active (#224)');
}
if (billingConfig.freeTierEnabled) {
  console.log('[lector] billing: derived Free account access active');
}

for (const { prefix, app: routes } of routeMounts) {
  app.route(prefix, routes);
}

// Capture unhandled errors to Sentry/GlitchTip. Deliberate HTTP errors
// (e.g. the identity seam's fail-closed 401, lib/user.ts) pass through with
// their intended status instead of being masked as 500s.
app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return err.getResponse();
  }
  Sentry.captureException(err);
  console.error(err);
  return c.json({ error: 'Internal Server Error' }, 500);
});

// Health check — reports the deployment mode so a canary can be smoke-checked
// end-to-end (e.g. curl .../health → {"ok":true,"mode":"cloud"}). It answers
// 503 when the API cannot open its database or write its data folder (#607),
// so the container health check goes red instead of hiding a broken API.
app.get('/health', (c) => {
  const storage = checkStorage();
  if (!storage.ok) {
    return c.json({ ok: false, mode: deploymentConfig.mode, error: storage.error }, 503);
  }
  return c.json({ ok: true, mode: deploymentConfig.mode });
});

const port = parseInt(process.env.PORT || '3457');

console.log(`Lector API running on http://localhost:${port}`);

// Background word→domain classifier for the fluency radar. No-op unless
// CLASSIFY_WORKER=1, so it only runs where it's explicitly enabled (this Hono
// process) and never under test/e2e.
startClassifyWorker();

// Background audio→transcript worker for podcast import (#185). No-op unless
// TRANSCRIBE_WORKER=1 — same opt-in shape as the classifier, so it never runs
// under test/e2e.
startTranscribeWorker();

startComplexityQueue();
startSimplifyQueue();

// Runtime dictionary fetch (#438). The image ships no databases, so this loop
// downloads the ones DICT_LANGS and the opted-in accounts ask for. It runs
// after the server is up and never gates readiness — a language with no
// dictionary yet still works through the AI lookup path.
startDictWorker();

// Cloud lifecycle mail (#558). No-op in selfhost. Sweeps day-1 and day-3
// templates. Welcome, Anki, and gloss-cap send from their own hooks.
startLifecycleEmailWorker();

const config = {
  port,
  fetch: app.fetch,
  idleTimeout: 120, // SSE streams for auto-evaluate need longer than the 10s default
};

export default config;
