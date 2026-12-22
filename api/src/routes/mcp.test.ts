/* eslint-disable @typescript-eslint/no-explicit-any -- the assertions walk parsed JSON-RPC bodies */
import '../test-guard';
import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { Hono } from 'hono';
import { randomBytes, randomUUID } from 'crypto';
import { db } from '../db';
import { makePatMiddleware } from '../lib/auth';
import { hashToken } from '../lib/crypto';
import { resolveUserId } from '../lib/user';
import {
  makeEntitlements,
  NO_STORAGE_LIMITS,
  setEntitlementsEngineForTests,
  type PlanLimits,
} from '../lib/entitlements';
import { makeMcpRoutes } from './mcp';

const USER_A = 'mcp-user-a';
const USER_B = 'mcp-user-b';
const TS = '2026-01-01T00:00:00Z';
const MODERN = '2026-07-28';

/** No limit on anything. Each plan-limit test sets the one cap it checks. */
const STRICT_BASE: PlanLimits = {
  ...NO_STORAGE_LIMITS,
  phraseSelectionWords: null,
  journalWordsPerMonth: null,
  maxCollections: null,
  maxLessons: null,
  llmRequestsPerMonth: null,
  ttsCharsPerMonth: null,
  wordGlossesPerMonth: null,
  phraseTranslationsPerDay: null,
  contextTranslationsPerDay: null,
  audioTranscriptionMinutesPerMonth: null,
};

/** Cloud shape: each token resolves to its own tenant. */
function buildApp(authRequired = true): Hono {
  const app = new Hono();
  app.use('/api/*', makePatMiddleware(authRequired));
  app.route(
    '/api/mcp',
    makeMcpRoutes({
      resolveUserId: (c) => resolveUserId(authRequired, c),
      trustedOrigins: () => ['http://localhost:3456'],
    }),
  );
  return app;
}

function createToken(userId: string, scopes: string[] = ['*']): string {
  const token = `ltr_${randomBytes(32).toString('base64url')}`;
  db.prepare(
    `INSERT INTO api_tokens (id, name, tokenHash, scopes, createdAt, expiresAt, userId)
     VALUES (?, 'mcp-test-token', ?, ?, ?, NULL, ?)`,
  ).run(randomUUID(), hashToken(token), JSON.stringify(scopes), new Date().toISOString(), userId);
  return token;
}

function reset() {
  for (const table of [
    'knownWords',
    'vocab',
    'lessons',
    'collections',
    'clozeSentences',
    'settings',
    'usage_counters',
  ]) {
    db.prepare(`DELETE FROM ${table} WHERE userId IN (?, ?)`).run(USER_A, USER_B);
  }
  db.prepare("DELETE FROM api_tokens WHERE name = 'mcp-test-token'").run();
}

function setActiveLanguage(userId: string, code: string) {
  db.prepare('INSERT OR REPLACE INTO settings (userId, key, value) VALUES (?, ?, ?)').run(
    userId,
    'targetLanguage',
    JSON.stringify(code),
  );
}

function seedWord(userId: string, word: string, state: string, language = 'af') {
  db.prepare('INSERT INTO knownWords (userId, word, language, state) VALUES (?, ?, ?, ?)').run(
    userId,
    word,
    language,
    state,
  );
}

function seedVocab(userId: string, text: string, translation: string, language = 'af') {
  db.prepare(
    `INSERT INTO vocab (id, text, type, sentence, translation, state, stateUpdatedAt, createdAt, language, userId)
     VALUES (?, ?, 'word', '', ?, 'level1', ?, ?, ?, ?)`,
  ).run(randomUUID(), text, translation, TS, TS, language, userId);
}

function seedLesson(userId: string, id: string, title: string, text: string, createdAt = TS) {
  const collectionId = `${id}-collection`;
  db.prepare(
    `INSERT INTO collections (id, title, author, language, createdAt, lastReadAt, userId)
     VALUES (?, ?, 'Test', 'af', ?, ?, ?)`,
  ).run(collectionId, title, createdAt, createdAt, userId);
  db.prepare(
    `INSERT INTO lessons (id, collectionId, title, textContent, wordCount, language, createdAt, lastReadAt, userId)
     VALUES (?, ?, ?, ?, 2, 'af', ?, ?, ?)`,
  ).run(id, collectionId, title, text, createdAt, createdAt, userId);
}

function vocabRows(userId: string) {
  return db
    .prepare(
      `SELECT text, type, sentence, translation, state, bookId, pushedToAnki, source, language
         FROM vocab WHERE userId = ? ORDER BY text`,
    )
    .all(userId) as Array<Record<string, unknown>>;
}

function knownState(userId: string, word: string) {
  return (
    db
      .prepare('SELECT state FROM knownWords WHERE userId = ? AND word = ? AND language = ?')
      .get(userId, word, 'af') as { state: string } | undefined
  )?.state;
}

let nextId = 1;

async function post(
  app: Hono,
  token: string | null,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return app.request('/api/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

/** A request in the initialize-based (legacy) style, which most clients send today. */
async function rpc(app: Hono, token: string, method: string, params?: unknown) {
  const res = await post(
    app,
    token,
    { jsonrpc: '2.0', id: nextId++, method, ...(params === undefined ? {} : { params }) },
    { 'MCP-Protocol-Version': '2025-11-25' },
  );
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

/** A request in the 2026-07-28 style: per-request _meta and mirrored headers. */
async function modern(
  app: Hono,
  token: string,
  method: string,
  params: Record<string, unknown> = {},
  headerOverrides: Record<string, string> = {},
) {
  const body = {
    jsonrpc: '2.0',
    id: nextId++,
    method,
    params: {
      ...params,
      _meta: {
        'io.modelcontextprotocol/protocolVersion': MODERN,
        'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1.0.0' },
        'io.modelcontextprotocol/clientCapabilities': {},
      },
    },
  };
  const headers: Record<string, string> = {
    'MCP-Protocol-Version': MODERN,
    'Mcp-Method': method,
    ...(typeof params.name === 'string' ? { 'Mcp-Name': params.name } : {}),
    ...headerOverrides,
  };
  const res = await post(app, token, body, headers);
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

async function callTool(app: Hono, token: string, name: string, args: Record<string, unknown>) {
  const { status, body } = await rpc(app, token, 'tools/call', { name, arguments: args });
  expect(status).toBe(200);
  return body.result as {
    isError?: boolean;
    content: Array<{ text: string }>;
    structuredContent: Record<string, any>;
  };
}

beforeEach(() => {
  reset();
  setActiveLanguage(USER_A, 'af');
  setActiveLanguage(USER_B, 'af');
});
afterEach(reset);

describe('MCP endpoint: transport and auth', () => {
  test('a bad token gets 401', async () => {
    const res = await post(buildApp(), 'ltr_not-a-real-token', {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    });
    expect(res.status).toBe(401);
  });

  test('no token gets 401 with a Bearer challenge, also in selfhost mode', async () => {
    for (const authRequired of [true, false]) {
      const res = await post(buildApp(authRequired), null, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
      });
      expect(res.status).toBe(401);
      expect(res.headers.get('WWW-Authenticate')).toContain('Bearer');
    }
  });

  test('a token without vocab:read cannot connect', async () => {
    const token = createToken(USER_A, ['collections:*']);
    const res = await post(buildApp(), token, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(res.status).toBe(403);
  });

  test('an untrusted Origin gets 403', async () => {
    const token = createToken(USER_A);
    const res = await post(
      buildApp(),
      token,
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { Origin: 'https://evil.example' },
    );
    expect(res.status).toBe(403);
  });

  test('the origin of the deployment passes behind a proxy that ends TLS', async () => {
    const token = createToken(USER_A);
    // The proxy sends the request on as http, and the browser Origin is https.
    const res = await buildApp().request('http://lector.example/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${token}`,
        Origin: 'https://lector.example',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(res.status).toBe(200);
  });

  test('an Origin on a different host or port, or one that is not a URL, gets 403', async () => {
    const token = createToken(USER_A);
    for (const origin of [
      'https://lector.example:8443',
      'https://evil.example',
      'null',
      'file://lector.example',
    ]) {
      const res = await buildApp().request('http://lector.example/api/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${token}`,
          Origin: origin,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
      expect(res.status).toBe(403);
    }
  });

  test('GET and DELETE get 405', async () => {
    const token = createToken(USER_A);
    for (const method of ['GET', 'DELETE']) {
      const res = await buildApp().request('/api/mcp', {
        method,
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(405);
      expect(res.headers.get('Allow')).toBe('POST');
    }
  });

  test('a notification gets 202 with no body', async () => {
    const token = createToken(USER_A);
    const res = await post(buildApp(), token, {
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    expect(res.status).toBe(202);
    expect(await res.text()).toBe('');
  });

  test('malformed JSON and batches are refused', async () => {
    const token = createToken(USER_A);
    const parse = await post(buildApp(), token, '{not json');
    expect(parse.status).toBe(400);
    expect(((await parse.json()) as any).error.code).toBe(-32700);
    const batch = await post(buildApp(), token, [{ jsonrpc: '2.0', id: 1, method: 'ping' }]);
    expect(batch.status).toBe(400);
    expect(((await batch.json()) as any).error.code).toBe(-32600);
  });
});

describe('MCP endpoint: legacy initialize handshake', () => {
  test('initialize echoes a supported version and sends the instructions', async () => {
    const token = createToken(USER_A);
    const { status, body } = await rpc(buildApp(), token, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    });
    expect(status).toBe(200);
    expect(body.result.protocolVersion).toBe('2025-06-18');
    expect(body.result.capabilities.tools).toBeDefined();
    expect(body.result.serverInfo.name).toBe('lector');
    expect(body.result.instructions).toContain('95%');
  });

  test('initialize with an unknown version answers the newest legacy version', async () => {
    const token = createToken(USER_A);
    const { body } = await rpc(buildApp(), token, 'initialize', {
      protocolVersion: '1999-01-01',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    });
    expect(body.result.protocolVersion).toBe('2025-11-25');
  });

  test('an unsupported MCP-Protocol-Version header gets 400', async () => {
    const token = createToken(USER_A);
    const res = await post(
      buildApp(),
      token,
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { 'MCP-Protocol-Version': '1999-01-01' },
    );
    expect(res.status).toBe(400);
  });

  test('tools/list gives the seven tools in a fixed order, none of them destructive', async () => {
    const token = createToken(USER_A);
    const { body } = await rpc(buildApp(), token, 'tools/list');
    const tools = body.result.tools as Array<{ name: string; annotations: any }>;
    expect(tools.map((t) => t.name)).toEqual([
      'get_progress',
      'list_words',
      'list_lessons',
      'get_lesson',
      'create_lesson',
      'mark_words',
      'save_words',
    ]);
    for (const tool of tools) expect(tool.annotations.destructiveHint).toBe(false);
  });

  test('an unknown tool is a protocol error', async () => {
    const token = createToken(USER_A);
    const { body } = await rpc(buildApp(), token, 'tools/call', { name: 'delete_everything' });
    expect(body.error.code).toBe(-32602);
  });
});

describe('MCP endpoint: 2026-07-28 requests', () => {
  test('server/discover lists the versions, the tools capability and the instructions', async () => {
    const token = createToken(USER_A);
    const { status, body } = await modern(buildApp(), token, 'server/discover');
    expect(status).toBe(200);
    expect(body.result.resultType).toBe('complete');
    expect(body.result.supportedVersions).toContain(MODERN);
    expect(body.result.capabilities.tools).toBeDefined();
    expect(body.result.instructions).toContain('create_lesson');
    expect(body.result._meta['io.modelcontextprotocol/serverInfo'].name).toBe('lector');
  });

  test('tools/call works with _meta and the mirrored headers', async () => {
    const token = createToken(USER_A);
    seedWord(USER_A, 'huis', 'known');
    const { status, body } = await modern(buildApp(), token, 'tools/call', {
      name: 'get_progress',
      arguments: {},
    });
    expect(status).toBe(200);
    expect(body.result.resultType).toBe('complete');
    expect(body.result.structuredContent.wordCounts.known).toBe(1);
  });

  test('a header that does not match the body gets HeaderMismatch', async () => {
    const token = createToken(USER_A);
    const wrongMethod = await modern(buildApp(), token, 'tools/list', {}, { 'Mcp-Method': 'ping' });
    expect(wrongMethod.status).toBe(400);
    expect(wrongMethod.body.error.code).toBe(-32020);

    const wrongName = await modern(
      buildApp(),
      token,
      'tools/call',
      { name: 'get_progress', arguments: {} },
      { 'Mcp-Name': 'list_words' },
    );
    expect(wrongName.status).toBe(400);
    expect(wrongName.body.error.code).toBe(-32020);
  });

  test('a base64 Mcp-Name header is decoded before the comparison', async () => {
    const token = createToken(USER_A);
    const encoded = `=?base64?${Buffer.from('get_progress').toString('base64')}?=`;
    const { status } = await modern(
      buildApp(),
      token,
      'tools/call',
      { name: 'get_progress', arguments: {} },
      { 'Mcp-Name': encoded },
    );
    expect(status).toBe(200);
  });

  test('an unsupported modern version gets UnsupportedProtocolVersion', async () => {
    const token = createToken(USER_A);
    const res = await post(
      buildApp(),
      token,
      {
        jsonrpc: '2.0',
        id: 9,
        method: 'tools/list',
        params: {
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2099-01-01',
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      },
      { 'MCP-Protocol-Version': '2099-01-01', 'Mcp-Method': 'tools/list' },
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as any;
    expect(body.error.code).toBe(-32022);
    expect(body.error.data.supported).toContain(MODERN);
    expect(body.error.data.requested).toBe('2099-01-01');
  });

  test('missing clientCapabilities gets Invalid params', async () => {
    const token = createToken(USER_A);
    const res = await post(
      buildApp(),
      token,
      {
        jsonrpc: '2.0',
        id: 9,
        method: 'tools/list',
        params: { _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN } },
      },
      { 'MCP-Protocol-Version': MODERN, 'Mcp-Method': 'tools/list' },
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error.code).toBe(-32602);
  });

  test('an unknown method gets 404 with Method not found', async () => {
    const token = createToken(USER_A);
    const { status, body } = await modern(buildApp(), token, 'resources/list');
    expect(status).toBe(404);
    expect(body.error.code).toBe(-32601);
  });
});

describe('MCP tools', () => {
  test('get_progress gives the languages, the word counts and the due cards', async () => {
    const token = createToken(USER_A);
    db.prepare('INSERT OR REPLACE INTO settings (userId, key, value) VALUES (?, ?, ?)').run(
      USER_A,
      'enabledLanguages',
      JSON.stringify(['af', 'de']),
    );
    seedWord(USER_A, 'huis', 'known');
    seedWord(USER_A, 'kat', 'known');
    seedWord(USER_A, 'hond', 'level2');
    seedWord(USER_A, 'Haus', 'known', 'de');
    db.prepare(
      `INSERT INTO clozeSentences (id, sentence, clozeWord, clozeIndex, translation, source, collection, nextReview, reviewCount, language, userId)
       VALUES (?, 'Die ___ is groot.', 'huis', 1, 'The house is big.', 'tatoeba', 'random', ?, 1, 'af', ?)`,
    ).run(randomUUID(), TS, USER_A);

    const result = await callTool(buildApp(), token, 'get_progress', {});
    expect(result.isError).toBeFalsy();
    const progress = result.structuredContent;
    expect(progress.language.code).toBe('af');
    expect(progress.activeLanguage).toBe('af');
    expect(progress.languages.map((l: { code: string }) => l.code)).toEqual(['af', 'de']);
    expect(progress.wordCounts.known).toBe(2);
    expect(progress.wordCounts.level2).toBe(1);
    expect(progress.wordCounts.total).toBe(3);
    expect(progress.dueCards).toBe(1);
    expect(JSON.parse(result.content[0].text)).toEqual(progress);
  });

  test('list_words filters by state, pages, and adds the saved meaning', async () => {
    const token = createToken(USER_A);
    for (const word of ['appel', 'boom', 'dak', 'eend']) seedWord(USER_A, word, 'known');
    seedWord(USER_A, 'fiets', 'level3');
    seedWord(USER_A, 'gras', 'ignored');
    seedVocab(USER_A, 'Boom', 'tree');

    const page1 = await callTool(buildApp(), token, 'list_words', { state: 'known', limit: 3 });
    expect(page1.structuredContent.total).toBe(4);
    expect(page1.structuredContent.words).toEqual([
      { word: 'appel', state: 'known', meaning: null },
      { word: 'boom', state: 'known', meaning: 'tree' },
      { word: 'dak', state: 'known', meaning: null },
    ]);
    expect(page1.structuredContent.nextOffset).toBe(3);

    const page2 = await callTool(buildApp(), token, 'list_words', {
      state: 'known',
      limit: 3,
      offset: 3,
    });
    expect(page2.structuredContent.words.map((w: { word: string }) => w.word)).toEqual(['eend']);
    expect(page2.structuredContent.nextOffset).toBeNull();

    const learning = await callTool(buildApp(), token, 'list_words', { state: 'learning' });
    expect(learning.structuredContent.words.map((w: { word: string }) => w.word)).toEqual([
      'fiets',
    ]);

    const all = await callTool(buildApp(), token, 'list_words', {});
    expect(all.structuredContent.total).toBe(6);
  });

  test('list_words rejects bad input as a tool error', async () => {
    const token = createToken(USER_A);
    for (const args of [
      { state: 'famous' },
      { limit: 0 },
      { limit: 2.5 },
      { offset: -1 },
      { language: 'xx' },
      { surprise: true },
    ]) {
      const result = await callTool(buildApp(), token, 'list_words', args);
      expect(result.isError).toBe(true);
    }
  });

  test('a language argument reads that language instead of the active one', async () => {
    const token = createToken(USER_A);
    seedWord(USER_A, 'huis', 'known');
    seedWord(USER_A, 'haus', 'known', 'de');
    const result = await callTool(buildApp(), token, 'list_words', { language: 'de' });
    expect(result.structuredContent.language).toBe('de');
    expect(result.structuredContent.words.map((w: { word: string }) => w.word)).toEqual(['haus']);
  });

  test('list_lessons gives the newest lessons first and no text', async () => {
    const token = createToken(USER_A);
    seedLesson(USER_A, 'lesson-old', 'Oud', 'ou teks', '2026-01-01T00:00:00Z');
    seedLesson(USER_A, 'lesson-new', 'Nuut', 'nuwe teks', '2026-02-01T00:00:00Z');
    const result = await callTool(buildApp(), token, 'list_lessons', { limit: 10 });
    const lessons = result.structuredContent.lessons as Array<Record<string, unknown>>;
    expect(lessons.map((l) => l.id)).toEqual(['lesson-new', 'lesson-old']);
    expect(lessons[0].collectionTitle).toBe('Nuut');
    expect(lessons[0]).not.toHaveProperty('textContent');

    const one = await callTool(buildApp(), token, 'list_lessons', { limit: 1 });
    expect(one.structuredContent.lessons).toHaveLength(1);
  });

  test('get_lesson gives the text of one lesson', async () => {
    const token = createToken(USER_A);
    seedLesson(USER_A, 'lesson-1', 'Die kat', 'Die kat sit.');
    const result = await callTool(buildApp(), token, 'get_lesson', { lesson_id: 'lesson-1' });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent.title).toBe('Die kat');
    expect(result.structuredContent.text).toBe('Die kat sit.');
    expect(result.structuredContent.truncated).toBe(false);

    const missing = await callTool(buildApp(), token, 'get_lesson', { lesson_id: 'nope' });
    expect(missing.isError).toBe(true);
    const noId = await callTool(buildApp(), token, 'get_lesson', {});
    expect(noId.isError).toBe(true);
  });

  test('get_lesson finds a lesson that is not in the active language', async () => {
    const token = createToken(USER_A);
    seedLesson(USER_A, 'lesson-de', 'Die Katze', 'Die Katze schläft.');
    db.prepare("UPDATE lessons SET language = 'de' WHERE id = 'lesson-de'").run();
    const result = await callTool(buildApp(), token, 'get_lesson', { lesson_id: 'lesson-de' });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent.language).toBe('de');
    expect(result.structuredContent.text).toBe('Die Katze schläft.');
  });

  test('list_words finds a meaning saved under a capitalised or upper-case form', async () => {
    const token = createToken(USER_A);
    seedWord(USER_A, 'appel', 'known');
    seedWord(USER_A, 'kat', 'known');
    seedVocab(USER_A, 'APPEL', 'apple');
    seedVocab(USER_A, 'kat', 'cat');
    const result = await callTool(buildApp(), token, 'list_words', {});
    expect(result.structuredContent.words).toEqual([
      { word: 'appel', state: 'known', meaning: 'apple' },
      { word: 'kat', state: 'known', meaning: 'cat' },
    ]);
  });

  test('create_lesson saves a collection and a lesson and reports the known words', async () => {
    const token = createToken(USER_A);
    seedWord(USER_A, 'die', 'known');
    seedWord(USER_A, 'kat', 'known');
    seedWord(USER_A, 'sit', 'level1');

    const result = await callTool(buildApp(), token, 'create_lesson', {
      title: 'Die kat',
      text: 'Die kat sit. Die kat slaap.',
    });
    expect(result.isError).toBeFalsy();
    const { lessonId, collectionId, coverage } = result.structuredContent;

    const lesson = db.prepare('SELECT * FROM lessons WHERE id = ?').get(lessonId) as Record<
      string,
      unknown
    >;
    expect(lesson.userId).toBe(USER_A);
    expect(lesson.language).toBe('af');
    expect(lesson.collectionId).toBe(collectionId);
    expect(lesson.textContent).toBe('Die kat sit. Die kat slaap.');
    expect(lesson.wordCount).toBe(6);
    const collection = db
      .prepare('SELECT * FROM collections WHERE id = ?')
      .get(collectionId) as Record<string, unknown>;
    expect(collection.userId).toBe(USER_A);
    expect(collection.title).toBe('Die kat');

    expect(coverage.wordTokens).toBe(6);
    expect(coverage.knownTokens).toBe(4);
    expect(coverage.knownPercent).toBe(66.7);
    expect(coverage.wordsNotKnown).toEqual(['sit', 'slaap']);
  });

  test('create_lesson rejects an empty title or text', async () => {
    const token = createToken(USER_A);
    for (const args of [
      { title: '', text: 'teks' },
      { title: 'Titel', text: '   ' },
      { title: 'x'.repeat(201), text: 'teks' },
    ]) {
      const result = await callTool(buildApp(), token, 'create_lesson', args);
      expect(result.isError).toBe(true);
    }
    expect(db.prepare('SELECT COUNT(*) AS n FROM lessons WHERE userId = ?').get(USER_A)).toEqual({
      n: 0,
    });
  });

  test('mark_words sets states and keeps an existing learning level', async () => {
    const token = createToken(USER_A);
    seedWord(USER_A, 'hond', 'level3');

    const known = await callTool(buildApp(), token, 'mark_words', {
      words: ['Kat', 'huis'],
      state: 'known',
    });
    expect(known.isError).toBeFalsy();
    const learning = await callTool(buildApp(), token, 'mark_words', {
      words: ['hond', 'vis'],
      state: 'learning',
    });
    expect(learning.isError).toBeFalsy();

    const states = Object.fromEntries(
      (
        db
          .prepare('SELECT word, state FROM knownWords WHERE userId = ? AND language = ?')
          .all(USER_A, 'af') as Array<{ word: string; state: string }>
      ).map((row) => [row.word, row.state]),
    );
    expect(states).toEqual({ kat: 'known', huis: 'known', hond: 'level3', vis: 'level1' });
  });

  test('mark_words rejects a bad state or an empty list', async () => {
    const token = createToken(USER_A);
    for (const args of [
      { words: ['kat'], state: 'new' },
      { words: [], state: 'known' },
      { words: [''], state: 'known' },
      { words: 'kat', state: 'known' },
    ]) {
      const result = await callTool(buildApp(), token, 'mark_words', args);
      expect(result.isError).toBe(true);
    }
  });
  test('save_words saves words and phrases as the reader does, with the assistant as source', async () => {
    const token = createToken(USER_A);
    const result = await callTool(buildApp(), token, 'save_words', {
      words: [
        { text: 'Kat', sentence: 'Die kat sit op die mat.', translation: 'cat' },
        {
          text: 'op die mat',
          sentence: 'Die kat sit op die mat.',
          translation: 'on the mat',
        },
      ],
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      language: 'af',
      created: 2,
      updated: 0,
      existing: 0,
    });
    expect(
      result.structuredContent.words.map((w: any) => [w.text, w.type, w.state, w.status]),
    ).toEqual([
      ['kat', 'word', 'level1', 'created'],
      ['op die mat', 'phrase', 'level1', 'created'],
    ]);

    expect(vocabRows(USER_A)).toEqual([
      {
        text: 'kat',
        type: 'word',
        sentence: 'Die kat sit op die mat.',
        translation: 'cat',
        state: 'level1',
        bookId: null,
        pushedToAnki: 0,
        source: 'assistant',
        language: 'af',
      },
      {
        text: 'op die mat',
        type: 'phrase',
        sentence: 'Die kat sit op die mat.',
        translation: 'on the mat',
        state: 'level1',
        bookId: null,
        pushedToAnki: 0,
        source: 'assistant',
        language: 'af',
      },
    ]);
    expect(knownState(USER_A, 'kat')).toBe('level1');
    expect(knownState(USER_A, 'op die mat')).toBe('level1');

    const words = await callTool(buildApp(), token, 'list_words', { state: 'learning' });
    expect(words.structuredContent.words).toContainEqual({
      word: 'kat',
      state: 'level1',
      meaning: 'cat',
    });
  });

  test('save_words saves a Vietnamese compound as a word', async () => {
    const token = createToken(USER_A);
    const result = await callTool(buildApp(), token, 'save_words', {
      language: 'vi',
      words: [
        { text: 'học sinh', sentence: 'Tôi là học sinh.', translation: 'student' },
        { text: 'tôi là', sentence: 'Tôi là học sinh.', translation: 'I am' },
      ],
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent.words.map((w: any) => [w.text, w.type])).toEqual([
      ['học sinh', 'word'],
      ['tôi là', 'phrase'],
    ]);
  });
  test('save_words keeps a saved word and adds only a missing sentence or meaning', async () => {
    const token = createToken(USER_A);
    seedWord(USER_A, 'appel', 'level3');
    seedVocab(USER_A, 'APPEL', '');
    seedWord(USER_A, 'kat', 'level2');
    seedVocab(USER_A, 'kat', 'cat');

    const args = {
      words: [
        { text: 'appel', sentence: 'Ek eet n appel.', translation: 'apple', state: 'known' },
        { text: 'kat', sentence: 'Die kat slaap.', translation: 'kitty' },
      ],
    };
    const first = await callTool(buildApp(), token, 'save_words', args);
    expect(first.isError).toBeFalsy();
    expect(first.structuredContent.words.map((w: any) => [w.text, w.state, w.status])).toEqual([
      ['APPEL', 'level3', 'updated'],
      ['kat', 'level2', 'updated'],
    ]);
    const rows = vocabRows(USER_A);
    expect(rows.map((r) => [r.text, r.sentence, r.translation, r.source])).toEqual([
      ['APPEL', 'Ek eet n appel.', 'apple', null],
      ['kat', 'Die kat slaap.', 'cat', null],
    ]);
    expect(knownState(USER_A, 'appel')).toBe('level3');

    const again = await callTool(buildApp(), token, 'save_words', args);
    expect(again.structuredContent).toMatchObject({ created: 0, updated: 0, existing: 2 });
    expect(vocabRows(USER_A)).toHaveLength(2);
  });

  test('save_words sets the state of a new word from the request and the known-word state', async () => {
    const token = createToken(USER_A);
    seedWord(USER_A, 'hond', 'level3');
    seedWord(USER_A, 'huis', 'known');
    seedWord(USER_A, 'vis', 'new');
    const result = await callTool(buildApp(), token, 'save_words', {
      words: [
        { text: 'hond', sentence: 'Die hond blaf.', translation: 'dog' },
        { text: 'huis', sentence: 'Die huis is groot.', translation: 'house' },
        { text: 'vis', sentence: 'Die vis swem.', translation: 'fish' },
        { text: 'boom', sentence: 'Die boom is hoog.', translation: 'tree', state: 'known' },
      ],
    });
    expect(result.structuredContent.words.map((w: any) => [w.text, w.state])).toEqual([
      ['hond', 'level3'],
      ['huis', 'known'],
      ['vis', 'level1'],
      ['boom', 'known'],
    ]);
    expect(vocabRows(USER_A).map((r) => [r.text, r.state])).toEqual([
      ['boom', 'known'],
      ['hond', 'level3'],
      ['huis', 'known'],
      ['vis', 'level1'],
    ]);
    expect(knownState(USER_A, 'hond')).toBe('level3');
    expect(knownState(USER_A, 'vis')).toBe('level1');
    expect(knownState(USER_A, 'boom')).toBe('known');
  });

  test('save_words keeps the first of two items with the same folded text', async () => {
    const token = createToken(USER_A);
    const result = await callTool(buildApp(), token, 'save_words', {
      words: [
        { text: 'Kat', sentence: 'Die kat sit.', translation: 'cat' },
        { text: 'kat', sentence: 'n Kat slaap.', translation: 'feline' },
      ],
    });
    expect(result.structuredContent.created).toBe(1);
    expect(vocabRows(USER_A).map((r) => r.translation)).toEqual(['cat']);
  });

  test('save_words rejects bad input and saves nothing', async () => {
    const token = createToken(USER_A);
    const good = { text: 'kat', sentence: 'Die kat sit.', translation: 'cat' };
    for (const args of [
      { words: [] },
      { words: 'kat' },
      { words: Array.from({ length: 101 }, (_, i) => ({ ...good, text: `w${i}` })) },
      { words: [good, { text: 'hond', translation: 'dog' }] },
      { words: [good, { text: 'hond', sentence: ' ', translation: 'dog' }] },
      { words: [good, { text: '', sentence: 'x', translation: 'y' }] },
      { words: [good, { ...good, text: 'hond', type: 'idiom' }] },
      { words: [good, { ...good, text: 'hond', state: 'ignored' }] },
      { words: [good, { ...good, text: 'hond', note: 'x' }] },
      { words: [good, 'hond'] },
      { words: [good], extra: true },
    ]) {
      const result = await callTool(buildApp(), token, 'save_words', args);
      expect(result.isError).toBe(true);
    }
    expect(vocabRows(USER_A)).toEqual([]);
    expect(knownState(USER_A, 'kat')).toBeUndefined();
  });
});

describe('MCP tools: token scopes', () => {
  test('a read-only token can read but cannot write', async () => {
    const token = createToken(USER_A, ['vocab:read', 'collections:read']);
    const read = await callTool(buildApp(), token, 'list_words', {});
    expect(read.isError).toBeFalsy();

    const write = await callTool(buildApp(), token, 'mark_words', {
      words: ['kat'],
      state: 'known',
    });
    expect(write.isError).toBe(true);
    expect(write.content[0].text).toContain('vocab:write');

    const create = await callTool(buildApp(), token, 'create_lesson', { title: 't', text: 'x' });
    expect(create.isError).toBe(true);
    expect(create.content[0].text).toContain('collections:write');

    const save = await callTool(buildApp(), token, 'save_words', {
      words: [{ text: 'kat', sentence: 'Die kat.', translation: 'cat' }],
    });
    expect(save.isError).toBe(true);
    expect(save.content[0].text).toContain('vocab:write');
    expect(vocabRows(USER_A)).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM knownWords WHERE userId = ?').get(USER_A)).toEqual(
      { n: 0 },
    );
  });

  test('a vocab-only token cannot read lessons', async () => {
    const token = createToken(USER_A, ['vocab:*']);
    const result = await callTool(buildApp(), token, 'list_lessons', {});
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('collections:read');
  });
});

describe('MCP tools: user scoping', () => {
  test("user A's token never returns user B's rows", async () => {
    const tokenA = createToken(USER_A);
    seedWord(USER_A, 'mine', 'known');
    seedWord(USER_B, 'theirs', 'known');
    seedVocab(USER_B, 'mine', 'secret meaning');
    seedLesson(USER_B, 'lesson-b', 'Geheim', 'geheime teks');
    db.prepare(
      `INSERT INTO clozeSentences (id, sentence, clozeWord, clozeIndex, translation, source, collection, nextReview, reviewCount, language, userId)
       VALUES (?, 'x ___', 'theirs', 1, 'x', 'tatoeba', 'random', ?, 1, 'af', ?)`,
    ).run(randomUUID(), TS, USER_B);

    const app = buildApp();
    const words = await callTool(app, tokenA, 'list_words', {});
    expect(words.structuredContent.words).toEqual([
      { word: 'mine', state: 'known', meaning: null },
    ]);

    const progress = await callTool(app, tokenA, 'get_progress', {});
    expect(progress.structuredContent.wordCounts.total).toBe(1);
    expect(progress.structuredContent.dueCards).toBe(0);
    expect(progress.structuredContent.lessonCount).toBe(0);

    const lessons = await callTool(app, tokenA, 'list_lessons', {});
    expect(lessons.structuredContent.lessons).toEqual([]);

    const lesson = await callTool(app, tokenA, 'get_lesson', { lesson_id: 'lesson-b' });
    expect(lesson.isError).toBe(true);
  });

  test("writes through user A's token land on user A only", async () => {
    const tokenA = createToken(USER_A);
    seedWord(USER_B, 'kat', 'level1');

    await callTool(buildApp(), tokenA, 'mark_words', { words: ['kat'], state: 'known' });
    await callTool(buildApp(), tokenA, 'create_lesson', { title: 'A', text: 'Die kat.' });
    seedVocab(USER_B, 'hond', 'dog');
    await callTool(buildApp(), tokenA, 'save_words', {
      words: [{ text: 'hond', sentence: 'Die hond.', translation: 'hound' }],
    });
    expect(vocabRows(USER_B).map((r) => [r.text, r.translation])).toEqual([['hond', 'dog']]);
    expect(vocabRows(USER_A).map((r) => [r.text, r.translation])).toEqual([['hond', 'hound']]);

    expect(
      db.prepare("SELECT state FROM knownWords WHERE userId = ? AND word = 'kat'").get(USER_B),
    ).toEqual({ state: 'level1' });
    expect(
      db.prepare("SELECT state FROM knownWords WHERE userId = ? AND word = 'kat'").get(USER_A),
    ).toEqual({ state: 'known' });
    expect(db.prepare('SELECT COUNT(*) AS n FROM lessons WHERE userId = ?').get(USER_B)).toEqual({
      n: 0,
    });
    expect(db.prepare('SELECT COUNT(*) AS n FROM lessons WHERE userId = ?').get(USER_A)).toEqual({
      n: 1,
    });
  });

  test("each token's active language is its own user's", async () => {
    const tokenA = createToken(USER_A);
    setActiveLanguage(USER_B, 'de');
    seedWord(USER_A, 'huis', 'known');
    const result = await callTool(buildApp(), tokenA, 'get_progress', {});
    expect(result.structuredContent.activeLanguage).toBe('af');
    expect(result.structuredContent.wordCounts.known).toBe(1);
  });
});

describe('MCP tools: plan limits', () => {
  let restore: (() => void) | null = null;

  function installStrictEngine(limits: Partial<PlanLimits>) {
    const planLimits: PlanLimits = { ...STRICT_BASE, ...limits };
    restore = setEntitlementsEngineForTests(
      makeEntitlements({
        enforced: true,
        freeTierEnabled: false,
        exemptEmails: new Set(),
        prices: [],
        planLimits: { free: planLimits, cloud: planLimits, plus: planLimits },
        resolveEmail: () => null,
        isByok: () => false,
        compedPlan: () => null,
        now: () => new Date('2026-07-15T12:00:00Z'),
      }),
    );
  }

  afterEach(() => {
    restore?.();
    restore = null;
  });

  test('create_lesson over the lesson limit saves nothing', async () => {
    installStrictEngine({ maxLessons: 1 });
    const token = createToken(USER_A);
    seedLesson(USER_A, 'existing', 'Bestaande', 'teks');

    const result = await callTool(buildApp(), token, 'create_lesson', {
      title: 'Nog een',
      text: 'Die kat sit.',
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent.error).toBe('plan_limit');
    expect(result.structuredContent.metric).toBe('maxLessons');
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM collections WHERE userId = ?').get(USER_A),
    ).toEqual({ n: 1 });
  });

  test('create_lesson over the lesson text size limit saves nothing', async () => {
    installStrictEngine({ maxLessonTextBytes: 10 });
    const token = createToken(USER_A);
    const result = await callTool(buildApp(), token, 'create_lesson', {
      title: 'Lank',
      text: 'Hierdie teks is te lank.',
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent.metric).toBe('maxLessonTextBytes');
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM collections WHERE userId = ?').get(USER_A),
    ).toEqual({ n: 0 });
  });

  test('mark_words over the known-word limit saves nothing', async () => {
    installStrictEngine({ maxKnownWords: 1 });
    const token = createToken(USER_A);
    const result = await callTool(buildApp(), token, 'mark_words', {
      words: ['een', 'twee'],
      state: 'known',
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent.metric).toBe('maxKnownWords');
    expect(db.prepare('SELECT COUNT(*) AS n FROM knownWords WHERE userId = ?').get(USER_A)).toEqual(
      { n: 0 },
    );
  });

  test('save_words over the vocabulary limit saves nothing', async () => {
    installStrictEngine({ maxVocabEntries: 1 });
    const token = createToken(USER_A);
    const result = await callTool(buildApp(), token, 'save_words', {
      words: [
        { text: 'een', sentence: 'Een kat.', translation: 'one' },
        { text: 'twee', sentence: 'Twee katte.', translation: 'two' },
      ],
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent.error).toBe('plan_limit');
    expect(result.structuredContent.metric).toBe('maxVocabEntries');
    expect(vocabRows(USER_A)).toEqual([]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM knownWords WHERE userId = ?').get(USER_A)).toEqual(
      { n: 0 },
    );
  });

  test('save_words over the known-word limit saves nothing', async () => {
    installStrictEngine({ maxKnownWords: 1 });
    const token = createToken(USER_A);
    const result = await callTool(buildApp(), token, 'save_words', {
      words: [
        { text: 'een', sentence: 'Een kat.', translation: 'one' },
        { text: 'twee', sentence: 'Twee katte.', translation: 'two' },
      ],
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent.metric).toBe('maxKnownWords');
    expect(vocabRows(USER_A)).toEqual([]);
  });
});
