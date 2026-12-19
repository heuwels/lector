import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  apiBase,
  apiUrl,
  apiFetch,
  lectorMode,
  isAuthRoute,
  isBareRoute,
  markTimeZoneSaved,
  TIME_ZONE_HEADER,
} from './api-base';

// The module reads `window.__ENV__` (browser) or `process.env` (server) at
// call time, so each test sets the environment it needs and restores after.
type EnvVars = { API_URL?: string; LECTOR_MODE?: string };
type EnvWindow = { __ENV__?: EnvVars };

let savedApiUrl: string | undefined;
let savedLectorMode: string | undefined;

function setWindowEnv(apiUrl?: string) {
  (globalThis as unknown as { window?: EnvWindow }).window =
    apiUrl === undefined ? {} : { __ENV__: { API_URL: apiUrl } };
}
function setWindowEnvVars(env?: EnvVars) {
  (globalThis as unknown as { window?: EnvWindow }).window =
    env === undefined ? {} : { __ENV__: env };
}
function clearWindow() {
  delete (globalThis as unknown as { window?: EnvWindow }).window;
}

beforeEach(() => {
  savedApiUrl = process.env.API_URL;
  savedLectorMode = process.env.LECTOR_MODE;
  delete process.env.API_URL;
  delete process.env.LECTOR_MODE;
  clearWindow();
});

afterEach(() => {
  if (savedApiUrl === undefined) delete process.env.API_URL;
  else process.env.API_URL = savedApiUrl;
  if (savedLectorMode === undefined) delete process.env.LECTOR_MODE;
  else process.env.LECTOR_MODE = savedLectorMode;
  clearWindow();
  vi.restoreAllMocks();
});

describe('apiBase', () => {
  it('defaults to localhost:3457 on the server when API_URL is unset', () => {
    expect(apiBase()).toBe('http://localhost:3457');
  });

  it('reads process.env.API_URL on the server, trimming a trailing slash', () => {
    process.env.API_URL = 'http://api-host:9999/';
    expect(apiBase()).toBe('http://api-host:9999');
  });

  it('reads window.__ENV__.API_URL in the browser', () => {
    setWindowEnv('https://lector.tailnet.ts.net:3457');
    expect(apiBase()).toBe('https://lector.tailnet.ts.net:3457');
  });

  it('trims a trailing slash from the injected browser value', () => {
    setWindowEnv('https://lector.example.com/');
    expect(apiBase()).toBe('https://lector.example.com');
  });

  it('falls back to localhost:3457 in the browser when __ENV__ is absent', () => {
    setWindowEnv(undefined); // window exists, but no __ENV__ (e.g. dev stub)
    expect(apiBase()).toBe('http://localhost:3457');
  });

  it('falls back to localhost:3457 in the browser when API_URL is empty', () => {
    setWindowEnv(''); // entrypoint wrote an empty API_URL
    expect(apiBase()).toBe('http://localhost:3457');
  });

  it('prefers the injected browser value over process.env.API_URL', () => {
    process.env.API_URL = 'http://server-only:1111';
    setWindowEnv('http://browser-value:3457');
    expect(apiBase()).toBe('http://browser-value:3457');
  });
});

describe('apiUrl', () => {
  it('joins an absolute path onto the base', () => {
    setWindowEnv('http://localhost:3457');
    expect(apiUrl('/api/vocab')).toBe('http://localhost:3457/api/vocab');
  });

  it('preserves the query string', () => {
    setWindowEnv('http://localhost:3457');
    expect(apiUrl('/api/cloze/due?limit=20&language=af')).toBe(
      'http://localhost:3457/api/cloze/due?limit=20&language=af',
    );
  });

  it('tolerates a path with no leading slash', () => {
    setWindowEnv('http://localhost:3457');
    expect(apiUrl('api/stats')).toBe('http://localhost:3457/api/stats');
  });
});

describe('route helpers', () => {
  it('isAuthRoute: the pre-session pages and their subpaths only', () => {
    expect(isAuthRoute('/login')).toBe(true);
    expect(isAuthRoute('/register')).toBe(true);
    expect(isAuthRoute('/reset-password/token-x')).toBe(true);
    // Mid-sign-in 2FA challenge: a session exists only after the code verifies.
    expect(isAuthRoute('/two-factor')).toBe(true);
    expect(isAuthRoute('/subscribe')).toBe(false);
    expect(isAuthRoute('/')).toBe(false);
  });

  it('isBareRoute: auth pages plus /subscribe (#224), nothing else', () => {
    expect(isBareRoute('/login')).toBe(true);
    expect(isBareRoute('/subscribe')).toBe(true);
    expect(isBareRoute('/')).toBe(false);
    expect(isBareRoute('/vocab')).toBe(false);
    // /subscribe is a single page, not a namespace.
    expect(isBareRoute('/subscribe/deeper')).toBe(false);
  });
});

describe('lectorMode', () => {
  it('defaults to selfhost on the server when LECTOR_MODE is unset', () => {
    expect(lectorMode()).toBe('selfhost');
  });

  it('reads process.env.LECTOR_MODE on the server', () => {
    process.env.LECTOR_MODE = 'cloud';
    expect(lectorMode()).toBe('cloud');
  });

  it('reads the injected window.__ENV__.LECTOR_MODE in the browser', () => {
    setWindowEnvVars({ LECTOR_MODE: 'cloud' });
    expect(lectorMode()).toBe('cloud');
  });

  it('defaults to selfhost in the browser when __ENV__ is absent (dev stub)', () => {
    setWindowEnvVars(undefined);
    expect(lectorMode()).toBe('selfhost');
  });

  it('reads unrecognized values as selfhost — never render cloud chrome by accident', () => {
    setWindowEnvVars({ LECTOR_MODE: 'staging' });
    expect(lectorMode()).toBe('selfhost');
  });

  it('prefers the browser-injected value over process.env, like apiBase', () => {
    process.env.LECTOR_MODE = 'cloud';
    setWindowEnvVars({ API_URL: 'http://x:3457' }); // window exists, no LECTOR_MODE injected
    expect(lectorMode()).toBe('selfhost');
  });
});

describe('apiFetch', () => {
  it('calls fetch with the resolved absolute URL and forwards init', async () => {
    setWindowEnv('http://localhost:3457');
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{}', { status: 200 }));

    const init = { method: 'POST', body: '{}' };
    await apiFetch('/api/vocab', init);

    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:3457/api/vocab',
      expect.objectContaining(init),
    );
  });

  it('returns a synthetic JSON 502 when fetch rejects (API unreachable)', async () => {
    setWindowEnv('http://localhost:3457');
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));

    const res = await apiFetch('/api/vocab');

    expect(res.status).toBe(502);
    expect(res.headers.get('content-type')).toContain('application/json');
    const body = await res.json();
    expect(body.error).toMatch(/unavailable/i);
  });
});

describe('apiFetch authRedirect (#616)', () => {
  function cloudWindow(replace: (url: string) => void) {
    (globalThis as unknown as { window?: unknown }).window = {
      __ENV__: { LECTOR_MODE: 'cloud', API_URL: 'https://api.example.com' },
      location: { pathname: '/journal', search: '', replace },
    };
  }

  it('returns a 401 or 402 with no redirect when authRedirect is false', async () => {
    const replace = vi.fn();
    cloudWindow(replace);
    for (const status of [401, 402]) {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status }));
      const res = await apiFetch('/api/journal/x', { method: 'PUT' }, { authRedirect: false });
      expect(res.status).toBe(status);
    }
    expect(replace).not.toHaveBeenCalled();
  });

  it('still redirects a 401 by default', async () => {
    const replace = vi.fn();
    cloudWindow(replace);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 401 }));
    await apiFetch('/api/journal/x');
    expect(replace).toHaveBeenCalledTimes(1);
  });
});

describe('apiFetch time zone header', () => {
  it('sends the device zone until the setting is saved, then stops', async () => {
    setWindowEnv('http://localhost:3457');
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{}', { status: 200 }));
    const sentZone = (call: number) =>
      new Headers((fetchMock.mock.calls[call][1] as RequestInit).headers).get(TIME_ZONE_HEADER);

    await apiFetch('/api/stats/today', { headers: { 'Content-Type': 'application/json' } });
    expect(sentZone(0)).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(
      new Headers((fetchMock.mock.calls[0][1] as RequestInit).headers).get('Content-Type'),
    ).toBe('application/json');

    markTimeZoneSaved();
    await apiFetch('/api/stats/today');
    expect(sentZone(1)).toBeNull();
  });
});
