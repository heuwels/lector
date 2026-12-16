/**
 * The last cloud account that the server confirmed on this device. AuthGuard
 * uses it only when the session check cannot reach the server, so a learner
 * with no connection still opens their own saved lessons. Sign-out clears it.
 */

const SESSION_KEY = 'lector-offline-user';

let verifiedTenant: string | null = null;

export function rememberSessionUser(userId: string): void {
  try {
    window.localStorage.setItem(SESSION_KEY, userId);
  } catch {
    /* storage blocked: offline sign-in is unavailable, nothing else breaks */
  }
}

export function rememberedSessionUser(): string | null {
  try {
    return window.localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

export function forgetSessionUser(): void {
  try {
    window.localStorage.removeItem(SESSION_KEY);
  } catch {
    /* nothing stored */
  }
}

/**
 * The tenant whose session the server confirmed in this page. The replay loop
 * sends only this tenant's queue, so a change never goes out under the cookie
 * of a different account.
 */
export function setVerifiedTenant(tenant: string | null): void {
  verifiedTenant = tenant;
}

export function getVerifiedTenant(): string | null {
  return verifiedTenant;
}
