import '../../test-guard';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { db } from '../../db';
import { LOCAL_USER_ID } from '../user';
import { getProvider, resetProvider, resolveProviderName } from './index';

function settings(values: Record<string, string>) {
  return (key: string) => values[key] ?? null;
}

const openaiSettings = {
  openaiUrl: 'https://openrouter.ai/api',
  openaiModel: 'google/gemini-2.5-flash-lite',
  openaiApiKey: 'sk-or-test',
};

describe('resolveProviderName', () => {
  test('a saved provider wins over every credential and env value', () => {
    expect(
      resolveProviderName(settings({ llmProvider: 'anthropic', ...openaiSettings }), {
        LLM_PROVIDER: 'openai',
      }),
    ).toBe('anthropic');
    expect(
      resolveProviderName(settings({ llmProvider: 'openai', anthropicApiKey: 'sk-ant-test' }), {
        LLM_PROVIDER: 'anthropic',
      }),
    ).toBe('openai');
  });

  test('a saved legacy provider name maps to the OpenAI-compatible provider', () => {
    expect(resolveProviderName(settings({ llmProvider: 'ollama' }), {})).toBe('openai');
  });

  test('LLM_PROVIDER=openai wins while no provider is saved', () => {
    expect(
      resolveProviderName(settings({ anthropicApiKey: 'sk-ant-test' }), { LLM_PROVIDER: 'openai' }),
    ).toBe('openai');
  });

  test('saved OpenAI-compatible settings win when no Anthropic credential exists', () => {
    expect(resolveProviderName(settings(openaiSettings), {})).toBe('openai');
    expect(resolveProviderName(settings(openaiSettings), { LLM_PROVIDER: 'anthropic' })).toBe(
      'openai',
    );
  });

  test('OpenAI-compatible env config wins when no Anthropic credential exists', () => {
    expect(resolveProviderName(settings({}), { OPENAI_COMPAT_URL: 'http://localhost:1234' })).toBe(
      'openai',
    );
    expect(resolveProviderName(settings({}), { OLLAMA_MODEL: 'llama3' })).toBe('openai');
  });

  test('an Anthropic credential keeps Anthropic as the default', () => {
    expect(
      resolveProviderName(settings({ anthropicApiKey: 'sk-ant-test', ...openaiSettings }), {}),
    ).toBe('anthropic');
    expect(
      resolveProviderName(settings({ claudeOauthToken: 'token', ...openaiSettings }), {}),
    ).toBe('anthropic');
    for (const key of [
      'ANTHROPIC_API_KEY',
      'CLAUDE_CODE_OAUTH_TOKEN',
      'CLAUDE_OAUTH_TOKEN',
      'ANTHROPIC_AUTH_TOKEN',
    ]) {
      expect(resolveProviderName(settings(openaiSettings), { [key]: 'secret' })).toBe('anthropic');
    }
  });

  test('an install with no configuration keeps the Anthropic default', () => {
    expect(resolveProviderName(settings({}), {})).toBe('anthropic');
    expect(resolveProviderName(settings({ openaiModel: '' }), {})).toBe('anthropic');
  });
});

describe('getProvider with no saved llmProvider', () => {
  const settingKeys = [
    'llmProvider',
    'openaiUrl',
    'openaiModel',
    'openaiApiKey',
    'anthropicApiKey',
    'claudeOauthToken',
    'anthropicAuthMode',
  ];
  const envKeys = [
    'LLM_PROVIDER',
    'LECTOR_MODE',
    'LECTOR_FREE_TIER',
    'BYOK_ENCRYPTION_KEY',
    'ANTHROPIC_API_KEY',
    'CLAUDE_CODE_OAUTH_TOKEN',
    'CLAUDE_OAUTH_TOKEN',
    'ANTHROPIC_AUTH_TOKEN',
    'OPENAI_COMPAT_URL',
    'OPENAI_COMPAT_MODEL',
    'OPENAI_COMPAT_API_KEY',
    'OPENAI_COMPAT_SIMPLIFY_MODEL',
    'OLLAMA_URL',
    'OLLAMA_MODEL',
    'APFEL_URL',
    'APFEL_MODEL',
    'LMSTUDIO_URL',
    'LMSTUDIO_MODEL',
    'LMSTUDIO_API_KEY',
  ];
  const placeholders = settingKeys.map(() => '?').join(', ');
  let previousSettings: Array<{ key: string; value: string }> = [];
  let previousEnv = new Map<string, string | undefined>();

  function saveSetting(key: string, value: string) {
    db.prepare(
      `INSERT INTO settings (userId, key, value) VALUES (?, ?, ?)
       ON CONFLICT(userId, key) DO UPDATE SET value = excluded.value`,
    ).run(LOCAL_USER_ID, key, JSON.stringify(value));
  }

  beforeEach(() => {
    previousSettings = db
      .prepare(`SELECT key, value FROM settings WHERE userId = ? AND key IN (${placeholders})`)
      .all(LOCAL_USER_ID, ...settingKeys) as Array<{ key: string; value: string }>;
    previousEnv = new Map(envKeys.map((key) => [key, process.env[key]]));
    db.prepare(`DELETE FROM settings WHERE userId = ? AND key IN (${placeholders})`).run(
      LOCAL_USER_ID,
      ...settingKeys,
    );
    for (const key of envKeys) delete process.env[key];
    resetProvider();
  });

  afterEach(() => {
    db.prepare(`DELETE FROM settings WHERE userId = ? AND key IN (${placeholders})`).run(
      LOCAL_USER_ID,
      ...settingKeys,
    );
    const restore = db.prepare('INSERT INTO settings (userId, key, value) VALUES (?, ?, ?)');
    for (const row of previousSettings) restore.run(LOCAL_USER_ID, row.key, row.value);
    for (const [key, value] of previousEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    resetProvider();
  });

  test('uses the OpenAI-compatible settings that the Settings page saved', () => {
    for (const [key, value] of Object.entries(openaiSettings)) saveSetting(key, value);

    const provider = getProvider();

    expect(provider.name).toBe('openai');
    expect(provider.model).toBe(openaiSettings.openaiModel);
  });

  test('uses the same settings when Docker Compose sets LLM_PROVIDER=anthropic', () => {
    process.env.LLM_PROVIDER = 'anthropic';
    for (const [key, value] of Object.entries(openaiSettings)) saveSetting(key, value);

    expect(getProvider().name).toBe('openai');
  });

  test('stays on Anthropic when an Anthropic key is saved', () => {
    saveSetting('anthropicApiKey', 'sk-ant-test');
    for (const [key, value] of Object.entries(openaiSettings)) saveSetting(key, value);

    expect(getProvider().name).toBe('anthropic');
  });

  describe('OPENAI_COMPAT_SIMPLIFY_MODEL', () => {
    async function requestFor(task: 'simplify' | 'chat') {
      const previousFetch = globalThis.fetch;
      let body: Record<string, unknown> = {};
      globalThis.fetch = (async (_url: string, init?: RequestInit) => {
        body = JSON.parse(init?.body as string);
        return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
      }) as unknown as typeof fetch;
      try {
        await getProvider().complete({
          messages: [{ role: 'user', content: 'Hi' }],
          maxTokens: 8192,
          task,
        });
      } finally {
        globalThis.fetch = previousFetch;
      }
      return body;
    }

    beforeEach(() => {
      process.env.LLM_PROVIDER = 'openai';
      process.env.OPENAI_COMPAT_URL = 'https://openrouter.ai/api';
      process.env.OPENAI_COMPAT_MODEL = 'base-model';
    });

    test('changes the model for simplify only, and still asks for no thinking', async () => {
      process.env.OPENAI_COMPAT_SIMPLIFY_MODEL = 'simplify-model';
      expect(await requestFor('simplify')).toMatchObject({
        model: 'simplify-model',
        reasoning: { effort: 'none' },
      });
      expect((await requestFor('chat')).model).toBe('base-model');
    });

    test('uses the main model when it is empty', async () => {
      process.env.OPENAI_COMPAT_SIMPLIFY_MODEL = '';
      expect((await requestFor('simplify')).model).toBe('base-model');
    });

    test('does not go to a server from the Settings page', async () => {
      process.env.OPENAI_COMPAT_SIMPLIFY_MODEL = 'simplify-model';
      saveSetting('openaiUrl', 'http://localhost:11434');
      saveSetting('openaiModel', 'llama3.1:8b');
      expect((await requestFor('simplify')).model).toBe('llama3.1:8b');
    });
  });
});
