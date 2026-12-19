import '../test-guard';
import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { db } from '../db';

const { default: app } = await import('../routes/settings');

// Settings write validation (#233): writes are checked against the known-key
// allowlist, and URL-shaped keys must parse as http(s) — their values become
// fetch targets that receive stored credentials.

const TEST_KEYS = [
  'timezone',
  'openaiUrl',
  'openaiApiKey',
  'ankiTransport',
  'targetLanguage',
  'enabledLanguages',
  'glossLanguage',
  'glossLanguageOverrides',
  'lastSeenRelease',
];

function clear() {
  db.prepare(`DELETE FROM settings WHERE key IN (${TEST_KEYS.map(() => '?').join(', ')})`).run(
    ...TEST_KEYS,
  );
}

function putBulk(body: unknown) {
  return app.request('/', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function putKey(key: string, value: unknown) {
  return app.request(`/${key}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value }),
  });
}

function storedValue(key: string): string | undefined {
  const row = db
    .prepare("SELECT value FROM settings WHERE userId = 'local' AND key = ?")
    .get(key) as { value: string } | undefined;
  return row?.value;
}

describe('settings write validation (#233)', () => {
  beforeEach(clear);
  afterEach(clear);

  test('known keys write (bulk and per-key)', async () => {
    expect((await putBulk({ timezone: 'Australia/Sydney' })).status).toBe(200);
    expect(storedValue('timezone')).toBe(JSON.stringify('Australia/Sydney'));

    expect((await putKey('timezone', 'Europe/Berlin')).status).toBe(200);
    expect(storedValue('timezone')).toBe(JSON.stringify('Europe/Berlin'));
  });

  test('lastSeenRelease takes a version and nothing else', async () => {
    expect((await putKey('lastSeenRelease', '3.18.0')).status).toBe(200);
    expect(storedValue('lastSeenRelease')).toBe(JSON.stringify('3.18.0'));

    for (const bad of ['v3.18.0', '3.18', 'latest', 3, '3.18.0-3-gabc1234']) {
      expect((await putKey('lastSeenRelease', bad)).status).toBe(400);
    }
    expect(storedValue('lastSeenRelease')).toBe(JSON.stringify('3.18.0'));
  });

  test('unknown key → 400 (per-key)', async () => {
    const res = await putKey('totallyMadeUp', 'x');
    expect(res.status).toBe(400);
    expect(storedValue('totallyMadeUp')).toBeUndefined();
  });

  test('unknown key → 400 and nothing from the batch is applied (bulk)', async () => {
    const res = await putBulk({ timezone: 'Australia/Sydney', totallyMadeUp: 'x' });
    expect(res.status).toBe(400);
    // Validate-before-write: the valid key in the same batch must not land.
    expect(storedValue('timezone')).toBeUndefined();
    expect(storedValue('totallyMadeUp')).toBeUndefined();
  });

  test('ankiTransport accepts only the two transports (#241)', async () => {
    expect((await putKey('ankiTransport', 'addon')).status).toBe(200);
    expect(storedValue('ankiTransport')).toBe(JSON.stringify('addon'));
    expect((await putKey('ankiTransport', 'ankiconnect')).status).toBe(200);

    expect((await putKey('ankiTransport', 'carrier-pigeon')).status).toBe(400);
    expect((await putKey('ankiTransport', 42)).status).toBe(400);
    expect(storedValue('ankiTransport')).toBe(JSON.stringify('ankiconnect'));
  });

  test('URL keys reject non-http(s) values', async () => {
    expect((await putKey('openaiUrl', 'not a url')).status).toBe(400);
    expect((await putKey('openaiUrl', 'javascript:alert(1)')).status).toBe(400);
    expect((await putKey('openaiUrl', 'ftp://example.com')).status).toBe(400);
    expect((await putKey('openaiUrl', 42)).status).toBe(400);
    expect(storedValue('openaiUrl')).toBeUndefined();
  });

  test('URL keys accept http(s), and empty string clears the endpoint', async () => {
    expect((await putKey('openaiUrl', 'http://localhost:1234/v1')).status).toBe(200);
    expect(storedValue('openaiUrl')).toBe(JSON.stringify('http://localhost:1234/v1'));

    expect((await putKey('openaiUrl', 'https://api.example.com/v1')).status).toBe(200);
    expect((await putKey('openaiUrl', '')).status).toBe(200);
    expect(storedValue('openaiUrl')).toBe(JSON.stringify(''));
  });

  test('glossLanguage accepts en and supported languages, rejects unknown values', async () => {
    expect((await putKey('glossLanguage', 'en')).status).toBe(200);
    expect(storedValue('glossLanguage')).toBe(JSON.stringify('en'));

    expect((await putKey('glossLanguage', 'es')).status).toBe(200);
    expect(storedValue('glossLanguage')).toBe(JSON.stringify('es'));

    expect((await putKey('glossLanguage', 'xx')).status).toBe(400);
    expect((await putKey('glossLanguage', 42)).status).toBe(400);
    expect(storedValue('glossLanguage')).toBe(JSON.stringify('es'));
  });

  test('sensitive keys stay writable and are masked on read', async () => {
    expect((await putKey('openaiApiKey', 'sk-test-not-real')).status).toBe(200);

    const single = await app.request('/openaiApiKey');
    expect(await single.json()).toBe(true);

    const bulk = await app.request('/');
    const all = (await bulk.json()) as Record<string, unknown>;
    expect(all.openaiApiKey).toBe(true);
  });
});

describe('opted-in languages (#442)', () => {
  beforeEach(clear);
  afterEach(clear);

  test('enabledLanguages accepts a list of supported languages', async () => {
    expect((await putKey('enabledLanguages', ['de', 'af'])).status).toBe(200);
    expect(storedValue('enabledLanguages')).toBe(JSON.stringify(['de', 'af']));
  });

  test('enabledLanguages rejects an empty list, an unknown pack and a non-array', async () => {
    const reason = async (value: unknown) =>
      ((await (await putKey('enabledLanguages', value)).json()) as { error: string }).error;

    expect(await reason([])).toBe('enabledLanguages must list at least one language');
    expect(await reason(['af', 'xx'])).toBe('enabledLanguages must list supported languages only');
    expect(await reason('af')).toBe('enabledLanguages must be an array of language codes');
    expect(storedValue('enabledLanguages')).toBeUndefined();
  });

  test('enabledLanguages rejects a repeated language', async () => {
    const res = await putKey('enabledLanguages', ['af', 'af']);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'enabledLanguages must not repeat a language',
    );
    expect(storedValue('enabledLanguages')).toBeUndefined();
  });

  test('switching language opts the account into it', async () => {
    expect((await putKey('targetLanguage', 'de')).status).toBe(200);
    expect(storedValue('enabledLanguages')).toBe(JSON.stringify(['de']));

    expect((await putKey('targetLanguage', 'af')).status).toBe(200);
    expect(storedValue('enabledLanguages')).toBe(JSON.stringify(['af', 'de']));
  });

  test('switching to an opted-in language leaves the list alone', async () => {
    await putKey('enabledLanguages', ['af', 'de']);
    expect((await putKey('targetLanguage', 'de')).status).toBe(200);
    expect(storedValue('enabledLanguages')).toBe(JSON.stringify(['af', 'de']));
  });

  test('a bulk write of both keys keeps the new language listed', async () => {
    expect((await putBulk({ enabledLanguages: ['af'], targetLanguage: 'fr' })).status).toBe(200);
    expect(storedValue('enabledLanguages')).toBe(JSON.stringify(['af', 'fr']));
  });

  test('a write of another key does not touch the list', async () => {
    expect((await putKey('timezone', 'Australia/Sydney')).status).toBe(200);
    expect(storedValue('enabledLanguages')).toBeUndefined();
  });
});

describe('gloss language settings (#583)', () => {
  beforeEach(() => {
    clear();
  });
  afterEach(() => {
    clear();
  });

  test('a language that cannot gloss is not writable, on both write paths', async () => {
    expect((await putKey('glossLanguage', 'en')).status).toBe(200);
    expect((await putKey('glossLanguage', 'la')).status).toBe(400);
    expect((await putBulk({ glossLanguage: 'la' })).status).toBe(400);
    expect((await putKey('glossLanguageOverrides', { de: 'la' })).status).toBe(400);
    expect((await putBulk({ glossLanguageOverrides: { de: 'la' } })).status).toBe(400);
    expect((await putKey('glossLanguageOverrides', { de: 'en' })).status).toBe(200);
    expect(storedValue('glossLanguage')).toBe(JSON.stringify('en'));
    expect((await putKey('glossLanguage', 'es')).status).toBe(200);
    expect(storedValue('glossLanguage')).toBe(JSON.stringify('es'));
  });

  test('an override is stored and a bad one rejects the batch', async () => {
    expect((await putKey('glossLanguageOverrides', { de: 'es', grc: 'en' })).status).toBe(200);
    expect(JSON.parse(storedValue('glossLanguageOverrides')!)).toEqual({ de: 'es', grc: 'en' });

    const sameAsStudy = await putBulk({ timezone: 'UTC', glossLanguageOverrides: { es: 'es' } });
    expect(sameAsStudy.status).toBe(400);
    expect(((await sameAsStudy.json()) as { error: string }).error).toContain('itself');
    expect(storedValue('timezone')).toBeUndefined();

    expect((await putKey('glossLanguageOverrides', { de: 'grc' })).status).toBe(400);
    expect((await putKey('glossLanguage', 'la')).status).toBe(400);
  });

  test('GET /gloss-languages: offered list, default, and each study language', async () => {
    await putBulk({
      enabledLanguages: ['de', 'es', 'grc'],
      targetLanguage: 'de',
      glossLanguage: 'es',
      glossLanguageOverrides: { grc: 'en' },
    });
    const body = (await (await app.request('/gloss-languages')).json()) as {
      offered: Array<{ code: string; name: string }>;
      default: string;
      languages: Array<Record<string, unknown>>;
    };
    const offeredCodes = body.offered.map((o) => o.code);
    expect(offeredCodes[0]).toBe('en');
    expect(offeredCodes.filter((code) => code === 'en')).toHaveLength(1);
    expect(offeredCodes).toContain('es');
    for (const code of ['grc', 'la', 'hbo', 'eo']) expect(offeredCodes).not.toContain(code);
    expect(body.offered.find((o) => o.code === 'es')?.name).toBe('Spanish');
    expect(body.default).toBe('es');
    expect((body as unknown as { overrides: unknown }).overrides).toEqual({ grc: 'en' });
    const byLanguage = Object.fromEntries(body.languages.map((l) => [l.language, l]));
    expect(byLanguage.de).toEqual({
      language: 'de',
      override: null,
      requested: 'es',
      effective: 'es',
      fallbackReason: null,
    });
    expect(byLanguage.es).toMatchObject({ effective: 'en', fallbackReason: 'same-as-study' });
    expect(byLanguage.grc).toMatchObject({ override: 'en', effective: 'en', fallbackReason: null });
  });

  test('GET /gloss-languages is not shadowed by GET /:key', async () => {
    const res = await app.request('/gloss-languages');
    expect(res.status).toBe(200);
    expect(await res.json()).not.toBeNull();
  });
});

// The availability gate (#585) is for the interface only, by the owner's
// decision. The API accepts a hidden pack like any other registry code.
describe('a hidden pack through the API (#585)', () => {
  beforeEach(clear);
  afterEach(clear);

  test('targetLanguage accepts the hidden English pack and opts the account in', async () => {
    expect((await putKey('targetLanguage', 'en')).status).toBe(200);
    expect(storedValue('targetLanguage')).toBe(JSON.stringify('en'));
    expect(storedValue('enabledLanguages')).toBe(JSON.stringify(['en']));
  });

  test('enabledLanguages accepts the hidden English pack', async () => {
    expect((await putKey('enabledLanguages', ['af', 'en'])).status).toBe(200);
    expect(storedValue('enabledLanguages')).toBe(JSON.stringify(['af', 'en']));
  });
});
