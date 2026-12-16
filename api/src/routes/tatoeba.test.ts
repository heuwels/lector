import '../test-guard';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { db } from '../db';
import { makeTatoebaRoutes, type TatoebaSearchResult } from './tatoeba';

const PREVIEW_ENV = 'LECTOR_PREVIEW_GLOSS_LANGUAGES';
const savedPreview = process.env[PREVIEW_ENV];

function clearSettings() {
  db.prepare(
    "DELETE FROM settings WHERE key IN ('targetLanguage', 'glossLanguage', 'glossLanguageOverrides')",
  ).run();
  if (savedPreview === undefined) delete process.env[PREVIEW_ENV];
  else process.env[PREVIEW_ENV] = savedPreview;
}

function stubResult(
  translations: { id: number; text: string; lang: string }[],
): TatoebaSearchResult {
  return {
    paging: { Sentences: { count: 1, pageCount: 1 } },
    results: [
      {
        id: 101,
        text: 'Der Hund schläft.',
        lang: 'deu',
        translations: [translations],
      },
    ],
  };
}

describe('tatoeba route — gloss language', () => {
  beforeEach(clearSettings);
  afterEach(clearSettings);

  test('defaults to eng when glossLanguage is unset', async () => {
    let requestedPath = '';
    const app = makeTatoebaRoutes(async (path) => {
      requestedPath = path;
      return stubResult([
        { id: 201, text: 'The dog is sleeping.', lang: 'eng' },
        { id: 202, text: 'El perro está durmiendo.', lang: 'spa' },
      ]);
    });

    const res = await app.request('/?language=de&query=Hund');
    expect(res.status).toBe(200);
    expect(requestedPath).toContain('from=deu');
    expect(requestedPath).toContain('to=eng');

    const body = (await res.json()) as {
      sentences: Array<{ translation?: { id: number; lang: string; text: string } }>;
    };
    expect(body.sentences[0].translation).toEqual({
      id: 201,
      text: 'The dog is sleeping.',
      lang: 'eng',
    });
  });

  test('requests spa and selects the Spanish translation when glossLanguage is es', async () => {
    process.env[PREVIEW_ENV] = 'es';
    db.prepare('INSERT OR REPLACE INTO settings (userId, key, value) VALUES (?, ?, ?)').run(
      'local',
      'glossLanguage',
      JSON.stringify('es'),
    );

    let requestedPath = '';
    const app = makeTatoebaRoutes(async (path) => {
      requestedPath = path;
      return stubResult([
        { id: 201, text: 'The dog is sleeping.', lang: 'eng' },
        { id: 202, text: 'El perro está durmiendo.', lang: 'spa' },
      ]);
    });

    const res = await app.request('/?language=de&query=Hund');
    expect(res.status).toBe(200);
    expect(requestedPath).toContain('from=deu');
    expect(requestedPath).toContain('to=spa');

    const body = (await res.json()) as {
      sentences: Array<{ translation?: { id: number; lang: string; text: string } }>;
    };
    expect(body.sentences[0].translation).toEqual({
      id: 202,
      text: 'El perro está durmiendo.',
      lang: 'spa',
    });
  });

  test('never asks Tatoeba for the study language as its own gloss', async () => {
    process.env[PREVIEW_ENV] = 'af';
    db.prepare('INSERT OR REPLACE INTO settings (userId, key, value) VALUES (?, ?, ?)').run(
      'local',
      'glossLanguage',
      JSON.stringify('af'),
    );
    let requestedPath = '';
    const app = makeTatoebaRoutes(async (path) => {
      requestedPath = path;
      return stubResult([{ id: 201, text: 'The dog sleeps.', lang: 'eng' }]);
    });

    expect((await app.request('/?language=af&query=hond')).status).toBe(200);
    expect(requestedPath).toContain('from=afr');
    expect(requestedPath).toContain('to=eng');
    expect(requestedPath).not.toContain('to=afr');
  });

  test('a stored gloss language the env no longer offers asks for eng', async () => {
    db.prepare('INSERT OR REPLACE INTO settings (userId, key, value) VALUES (?, ?, ?)').run(
      'local',
      'glossLanguage',
      JSON.stringify('es'),
    );
    let requestedPath = '';
    const app = makeTatoebaRoutes(async (path) => {
      requestedPath = path;
      return stubResult([]);
    });
    await app.request('/?language=de&query=Hund');
    expect(requestedPath).toContain('to=eng');
  });

  test('two study languages with different overrides get different targets', async () => {
    process.env[PREVIEW_ENV] = 'es,fr';
    db.prepare('INSERT OR REPLACE INTO settings (userId, key, value) VALUES (?, ?, ?)').run(
      'local',
      'glossLanguageOverrides',
      JSON.stringify({ de: 'es', it: 'fr' }),
    );
    const paths: string[] = [];
    const app = makeTatoebaRoutes(async (path) => {
      paths.push(path);
      return stubResult([]);
    });
    await app.request('/?language=de&query=Hund');
    await app.request('/?language=it&query=cane');
    await app.request('/?language=nl&query=hond');
    expect(paths[0]).toContain('to=spa');
    expect(paths[1]).toContain('to=fra');
    expect(paths[2]).toContain('to=eng');
  });
});
