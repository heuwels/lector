/**
 * Better Auth browser client (#218) — only ever exercised in cloud mode
 * (selfhost never mounts /api/auth/* and never renders the auth pages).
 *
 * baseURL resolves through the same runtime rail as every API call
 * (window.__ENV__.API_URL → api-base.ts); the engine mounts at /api/auth,
 * the client's default basePath. Cookies must ride cross-origin in dev
 * (UI :3456 → API :3457, same-site), hence credentials: 'include' — cloud
 * CORS pins origins + allows credentials (api/src/index.ts).
 */
import { createAuthClient } from 'better-auth/react';
import { twoFactorClient } from 'better-auth/client/plugins';
import { apiBase } from './api-base';

export const authClient = createAuthClient({
  baseURL: apiBase(),
  fetchOptions: {
    credentials: 'include',
  },
  // The BYO OIDC provider (#218) signs in through signIn.social with provider
  // 'oidc'. better-auth 1.7 registers a genericOAuth provider as a social
  // provider, so it needs no client plugin. The server half is in
  // api/src/lib/accounts.ts (genericOAuth, providerId 'oidc').
  // twoFactorClient types the twoFactor.* methods and the twoFactorRedirect
  // sign-in response; the login page owns the actual /two-factor routing (no
  // onTwoFactorRedirect here — it would force a full page reload).
  plugins: [twoFactorClient()],
});

// Route helpers live in api-base (this module imports it; the reverse would
// cycle). Re-exported here since consumers reach for them alongside the client.
export { AUTH_ROUTES, BILLING_ROUTE, isAuthRoute, isBareRoute } from './api-base';
