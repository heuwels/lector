import '../test-guard';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { db } from '../db';
import { makeTatoebaRoutes, type TatoebaSearchResult } from './tatoeba';

function clearSettings() {
  db.prepare("DELETE FROM settings WHERE key IN ('targetLanguage', 'glossLanguage')").run();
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
});
