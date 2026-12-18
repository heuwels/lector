'use client';

import { apiFetch } from '@/lib/api-base';
import { DEFAULT_GLOSS_LANGUAGE, isGlossLanguageCode } from '@/lib/languages';
import { isLocale, type Locale } from './config';
import { setLocale } from './locale-store';

/**
 * The language of a link into the app, for example `/register?lang=es`. The
 * Lector website sends it with its sign-up links, so the app opens in the
 * language of the page that the reader came from.
 */
export const SIGNUP_LANGUAGE_PARAM = 'lang';

/**
 * localStorage key of a language that came from a link. It stays until the
 * account has its default meaning language, which needs a signed-in session.
 */
export const PENDING_SIGNUP_LANGUAGE_KEY = 'lector-signup-language';

const GLOSS_LANGUAGE_PATH = '/api/settings/glossLanguage';

/** The interface language that a query string asks for, or null. */
export function signupLanguageFromSearch(search: string): Locale | null {
  const value = new URLSearchParams(search).get(SIGNUP_LANGUAGE_PARAM)?.toLowerCase();
  return isLocale(value) ? value : null;
}

/** Add the language to an app URL, so the next page load still has it. */
export function withSignupLanguage(url: string, language: Locale | null): string {
  if (!language) return url;
  const [beforeHash, hash = ''] = url.split('#');
  const separator = beforeHash.includes('?') ? '&' : '?';
  const next = `${beforeHash}${separator}${SIGNUP_LANGUAGE_PARAM}=${language}`;
  return hash ? `${next}#${hash}` : next;
}

/** The language of the link that this browser followed, while it waits for an account. */
export function pendingSignupLanguage(): Locale | null {
  try {
    const stored = localStorage.getItem(PENDING_SIGNUP_LANGUAGE_KEY);
    return isLocale(stored) ? stored : null;
  } catch {
    return null;
  }
}

/**
 * Read the language of the current URL. Make it the interface language of this
 * browser, keep it for the default meaning language, and remove it from the
 * address bar. Returns the language, or null when the URL has none.
 */
export function adoptSignupLanguage(): Locale | null {
  const language = signupLanguageFromSearch(window.location.search);
  if (!language) return null;
  setLocale(language);
  try {
    localStorage.setItem(PENDING_SIGNUP_LANGUAGE_KEY, language);
  } catch {
    // Without storage the interface language still applies to this page.
  }
  const url = new URL(window.location.href);
  url.searchParams.delete(SIGNUP_LANGUAGE_PARAM);
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  return language;
}

/**
 * Give the account the pending language as its default meaning language. An
 * account that has a default keeps it. The pending language stays when the
 * API does not answer, for example before sign-in, so a later call can try
 * again. Returns true when no language is pending after the call.
 */
export async function applyPendingMeaningLanguage(): Promise<boolean> {
  const language = pendingSignupLanguage();
  if (!language) return true;
  try {
    // No redirect: this runs on the sign-up page, where a 401 is the usual answer.
    const current = await apiFetch(GLOSS_LANGUAGE_PATH, undefined, { authRedirect: false });
    if (!current.ok) return false;
    const stored: unknown = await current.json();
    const wanted = isGlossLanguageCode(language) && language !== DEFAULT_GLOSS_LANGUAGE;
    if ((stored === null || stored === undefined) && wanted) {
      const saved = await apiFetch(
        GLOSS_LANGUAGE_PATH,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ value: language }),
        },
        { authRedirect: false },
      );
      if (!saved.ok) return false;
    }
    localStorage.removeItem(PENDING_SIGNUP_LANGUAGE_KEY);
    return true;
  } catch {
    return false;
  }
}
