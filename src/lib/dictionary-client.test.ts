import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  invalidateLookupCache,
  lookupWordRemote,
  setLookupGlossLanguage,
} from './dictionary-client';

describe('dictionary-client session cache', () => {
  beforeEach(() => {
    setLookupGlossLanguage('');
    invalidateLookupCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setLookupGlossLanguage('');
    invalidateLookupCache();
  });

  it('isolates cached lookups by glossLanguage', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const gloss = url.includes('glossLanguage=fr') ? 'chien' : 'dog';
      return new Response(
        JSON.stringify({
          entry: { word: 'hund', senses: [{ partOfSpeech: 'noun', gloss }], source: 'cache' },
        }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const frEntry = await lookupWordRemote('Hund', 'fr');
    const enEntry = await lookupWordRemote('Hund', 'en');
    const frEntryCached = await lookupWordRemote('Hund', 'fr');

    expect(frEntry?.senses[0]?.gloss).toBe('chien');
    expect(enEntry?.senses[0]?.gloss).toBe('dog');
    expect(frEntryCached?.senses[0]?.gloss).toBe('chien');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('clears cached lookups when active glossLanguage changes', async () => {
    let currentGloss = 'dog';
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          entry: {
            word: 'hund',
            senses: [{ partOfSpeech: 'noun', gloss: currentGloss }],
            source: 'cache',
          },
        }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    setLookupGlossLanguage('en');
    const first = await lookupWordRemote('Hund');
    expect(first?.senses[0]?.gloss).toBe('dog');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    currentGloss = 'chien';
    setLookupGlossLanguage('fr');
    const second = await lookupWordRemote('Hund');
    expect(second?.senses[0]?.gloss).toBe('chien');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('invalidates a single word across all gloss languages', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          entry: { word: 'hund', senses: [{ partOfSpeech: 'noun', gloss: 'dog' }] },
        }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    await lookupWordRemote('Hund', 'en');
    await lookupWordRemote('Hund', 'fr');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    invalidateLookupCache('Hund');

    await lookupWordRemote('Hund', 'en');
    await lookupWordRemote('Hund', 'fr');
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
