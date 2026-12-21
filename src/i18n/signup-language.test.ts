import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.fn();
vi.mock('@/lib/api-base', () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));

import { LOCALE_STORAGE_KEY } from './config';
import {
  PENDING_SIGNUP_LANGUAGE_KEY,
  adoptSignupLanguage,
  applyPendingMeaningLanguage,
  pendingSignupLanguage,
  signupLanguageFromSearch,
  withSignupLanguage,
} from './signup-language';

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

// The unit tests run in Node. This is the part of the browser that the code uses.
class MemoryStorage {
  private items = new Map<string, string>();
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
  clear() {
    this.items.clear();
  }
}

const ORIGIN = 'https://app.test';
let address = new URL('/', ORIGIN);
const visit = (path: string) => {
  address = new URL(path, ORIGIN);
};
const fakeWindow = {
  get location() {
    return address;
  },
  history: {
    state: null,
    replaceState: (_state: unknown, _title: string, path: string) => visit(path),
  },
  dispatchEvent: () => true,
};

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage());
  vi.stubGlobal('window', fakeWindow);
  apiFetch.mockReset();
  visit('/');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('signupLanguageFromSearch', () => {
  it('reads a language that the interface has', () => {
    expect(signupLanguageFromSearch('?lang=es')).toBe('es');
    expect(signupLanguageFromSearch('?next=%2Fsubscribe&lang=ES')).toBe('es');
    expect(signupLanguageFromSearch('?lang=en')).toBe('en');
  });

  it('ignores a language that the interface does not have', () => {
    expect(signupLanguageFromSearch('?lang=xx')).toBeNull();
    expect(signupLanguageFromSearch('?lang=')).toBeNull();
    expect(signupLanguageFromSearch('')).toBeNull();
  });
});

describe('withSignupLanguage', () => {
  it('adds the language to a URL with and without a query', () => {
    expect(withSignupLanguage('https://app.test/', 'es')).toBe('https://app.test/?lang=es');
    expect(withSignupLanguage('https://app.test/subscribe?plan=cloud', 'es')).toBe(
      'https://app.test/subscribe?plan=cloud&lang=es',
    );
  });

  it('leaves the URL unchanged when no language is pending', () => {
    expect(withSignupLanguage('https://app.test/subscribe?plan=cloud', null)).toBe(
      'https://app.test/subscribe?plan=cloud',
    );
  });
});

describe('adoptSignupLanguage', () => {
  it('sets the interface language, keeps it as pending and cleans the address bar', () => {
    visit('/register?next=%2Fsubscribe%3Fplan%3Dcloud&lang=es');
    expect(adoptSignupLanguage()).toBe('es');
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('es');
    expect(pendingSignupLanguage()).toBe('es');
    expect(address.pathname + address.search).toBe('/register?next=%2Fsubscribe%3Fplan%3Dcloud');
  });

  it('does nothing for a URL with no language', () => {
    visit('/register');
    expect(adoptSignupLanguage()).toBeNull();
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBeNull();
    expect(pendingSignupLanguage()).toBeNull();
  });

  it('does not change a selection for a language that it does not know', () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, 'es');
    visit('/register?lang=xx');
    expect(adoptSignupLanguage()).toBeNull();
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('es');
  });
});

describe('applyPendingMeaningLanguage', () => {
  it('makes no request when no language is pending', async () => {
    expect(await applyPendingMeaningLanguage()).toBe(true);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('saves the language as the default meaning language of a new account', async () => {
    localStorage.setItem(PENDING_SIGNUP_LANGUAGE_KEY, 'es');
    apiFetch.mockResolvedValueOnce(json(null)).mockResolvedValueOnce(json({ success: true }));

    expect(await applyPendingMeaningLanguage()).toBe(true);

    expect(apiFetch).toHaveBeenCalledTimes(2);
    const [path, init, options] = apiFetch.mock.calls[1];
    expect(path).toBe('/api/settings/glossLanguage');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body)).toEqual({ value: 'es' });
    expect(options).toEqual({ authRedirect: false });
    expect(pendingSignupLanguage()).toBeNull();
  });

  it('keeps the default that an account has', async () => {
    localStorage.setItem(PENDING_SIGNUP_LANGUAGE_KEY, 'es');
    apiFetch.mockResolvedValueOnce(json('de'));

    expect(await applyPendingMeaningLanguage()).toBe(true);

    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(pendingSignupLanguage()).toBeNull();
  });

  it('saves nothing for English, which is the default', async () => {
    localStorage.setItem(PENDING_SIGNUP_LANGUAGE_KEY, 'en');
    apiFetch.mockResolvedValueOnce(json(null));

    expect(await applyPendingMeaningLanguage()).toBe(true);

    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(pendingSignupLanguage()).toBeNull();
  });

  it('keeps the language pending before sign-in, with no redirect', async () => {
    localStorage.setItem(PENDING_SIGNUP_LANGUAGE_KEY, 'es');
    apiFetch.mockResolvedValueOnce(json({ error: 'Unauthorized' }, 401));

    expect(await applyPendingMeaningLanguage()).toBe(false);

    expect(apiFetch.mock.calls[0][2]).toEqual({ authRedirect: false });
    expect(pendingSignupLanguage()).toBe('es');
  });

  it('keeps the language pending when the save fails', async () => {
    localStorage.setItem(PENDING_SIGNUP_LANGUAGE_KEY, 'es');
    apiFetch.mockResolvedValueOnce(json(null)).mockResolvedValueOnce(json({ error: 'x' }, 500));

    expect(await applyPendingMeaningLanguage()).toBe(false);
    expect(pendingSignupLanguage()).toBe('es');
  });
});
