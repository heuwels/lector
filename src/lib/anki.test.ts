import { describe, it, expect, vi, beforeEach } from 'vitest';

const { activeLanguage } = vi.hoisted(() => ({ activeLanguage: { code: 'af' } }));

vi.mock('./language-cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./language-cache')>()),
  readLanguageCache: () => activeLanguage.code,
}));

import { ankiCardToState, reconcileAnkiStates, findNewAnkiWords } from './anki';
import type { WordState } from '@/types';

beforeEach(() => {
  activeLanguage.code = 'af';
});

describe('ankiCardToState', () => {
  it('New (type 0) → null (no learning signal yet)', () => {
    expect(ankiCardToState(0, 0)).toBeNull();
  });

  it('Learning (type 1) → level1', () => {
    expect(ankiCardToState(1, 0)).toBe('level1');
  });

  it('Relearning (type 3) → level2', () => {
    expect(ankiCardToState(3, 0)).toBe('level2');
  });

  it('Young review (type 2, interval 1) → level4', () => {
    expect(ankiCardToState(2, 1)).toBe('level4');
  });

  it('Young review (type 2, interval 20) → level4', () => {
    expect(ankiCardToState(2, 20)).toBe('level4');
  });

  it('Mature boundary (type 2, interval 21) → known', () => {
    expect(ankiCardToState(2, 21)).toBe('known');
  });

  it('Mature (type 2, interval 100) → known', () => {
    expect(ankiCardToState(2, 100)).toBe('known');
  });
});

describe('reconcileAnkiStates', () => {
  const anki = (type: number, interval: number) => ({ type, interval });

  it('upgrades new → known when card is Mature', () => {
    const entries = [{ id: '1', text: 'hond', state: 'new' as WordState }];
    const updates = reconcileAnkiStates(entries, new Map([['hond', anki(2, 25)]]));
    expect(updates).toEqual([{ id: '1', newState: 'known' }]);
  });

  it('ignores a New card — leaves the entry unchanged', () => {
    const entries = [{ id: '1', text: 'kat', state: 'new' as WordState }];
    const updates = reconcileAnkiStates(entries, new Map([['kat', anki(0, 0)]]));
    expect(updates).toHaveLength(0);
  });

  it('upgrades new → level1 for a Learning card', () => {
    const entries = [{ id: '1', text: 'vis', state: 'new' as WordState }];
    const updates = reconcileAnkiStates(entries, new Map([['vis', anki(1, 0)]]));
    expect(updates).toEqual([{ id: '1', newState: 'level1' }]);
  });

  it('upgrades new → level2 for a Relearning card', () => {
    const entries = [{ id: '1', text: 'voël', state: 'new' as WordState }];
    const updates = reconcileAnkiStates(entries, new Map([['voël', anki(3, 0)]]));
    expect(updates).toEqual([{ id: '1', newState: 'level2' }]);
  });

  it('upgrades new → level4 for a Young card', () => {
    const entries = [{ id: '1', text: 'boom', state: 'new' as WordState }];
    const updates = reconcileAnkiStates(entries, new Map([['boom', anki(2, 10)]]));
    expect(updates).toEqual([{ id: '1', newState: 'level4' }]);
  });

  it('does not upgrade when current state already matches', () => {
    const entries = [{ id: '1', text: 'maan', state: 'level4' as WordState }];
    const updates = reconcileAnkiStates(entries, new Map([['maan', anki(2, 10)]]));
    expect(updates).toHaveLength(0);
  });

  it('never demotes — known stays known when Anki also says known (Mature)', () => {
    const entries = [{ id: '1', text: 'son', state: 'known' as WordState }];
    const updates = reconcileAnkiStates(entries, new Map([['son', anki(2, 25)]]));
    expect(updates).toHaveLength(0);
  });

  it('never demotes — known stays when Anki says Relearning (level2)', () => {
    const entries = [{ id: '1', text: 'see', state: 'known' as WordState }];
    const updates = reconcileAnkiStates(entries, new Map([['see', anki(3, 0)]]));
    expect(updates).toHaveLength(0);
  });

  it('skips ignored entries even when Anki has a Mature card', () => {
    const entries = [{ id: '1', text: 'grond', state: 'ignored' as WordState }];
    const updates = reconcileAnkiStates(entries, new Map([['grond', anki(2, 100)]]));
    expect(updates).toHaveLength(0);
  });

  it('matches an entry by the folded key of the active language', () => {
    activeLanguage.code = 'vi';
    const entries = [
      { id: '1', text: 'hòa', state: 'new' as WordState },
      { id: '2', text: 'Thúy', state: 'new' as WordState },
    ];
    const ankiStates = new Map([
      ['hoà', anki(1, 0)],
      ['thuý', anki(2, 25)],
    ]);
    const knownStates = new Map<string, WordState>([
      ['hoà', 'level3'],
      ['thuý', 'ignored'],
    ]);
    expect(reconcileAnkiStates(entries, ankiStates, knownStates)).toEqual([
      { id: '1', newState: 'level3' },
    ]);
  });

  it('keeps the higher level that the word list has for the entry', () => {
    const entries = [
      { id: '1', text: 'Kat', state: 'new' as WordState },
      { id: '2', text: 'boom', state: 'new' as WordState },
    ];
    const ankiStates = new Map([
      ['kat', anki(1, 0)],
      ['boom', anki(2, 10)],
    ]);
    const knownStates = new Map<string, WordState>([
      ['kat', 'known'],
      ['boom', 'level2'],
    ]);
    expect(reconcileAnkiStates(entries, ankiStates, knownStates)).toEqual([
      { id: '1', newState: 'known' },
      { id: '2', newState: 'level4' },
    ]);
  });

  it('raises an entry to the word-list level when Anki is not ahead of the entry', () => {
    const entries = [
      { id: 'equal', text: 'kat', state: 'level1' as WordState },
      { id: 'behind', text: 'boom', state: 'level3' as WordState },
      { id: 'ahead', text: 'huis', state: 'level4' as WordState },
    ];
    const updates = reconcileAnkiStates(
      entries,
      new Map(entries.map(({ text }) => [text, anki(1, 0)])),
      new Map<string, WordState>([
        ['kat', 'known'],
        ['boom', 'level4'],
        ['huis', 'level2'],
      ]),
    );
    expect(updates).toEqual([
      { id: 'equal', newState: 'known' },
      { id: 'behind', newState: 'level4' },
    ]);
  });

  it('skips an entry whose word is ignored in the word list', () => {
    const entries = [{ id: '1', text: 'kat', state: 'new' as WordState }];
    const updates = reconcileAnkiStates(
      entries,
      new Map([['kat', anki(2, 100)]]),
      new Map<string, WordState>([['kat', 'ignored']]),
    );
    expect(updates).toHaveLength(0);
  });

  it('skips words absent from Anki', () => {
    const entries = [{ id: '1', text: 'veld', state: 'new' as WordState }];
    const updates = reconcileAnkiStates(entries, new Map());
    expect(updates).toHaveLength(0);
  });

  it('matches case-insensitively', () => {
    const entries = [{ id: '1', text: 'Hond', state: 'new' as WordState }];
    const updates = reconcileAnkiStates(entries, new Map([['hond', anki(2, 25)]]));
    expect(updates).toEqual([{ id: '1', newState: 'known' }]);
  });

  it('handles multiple entries independently', () => {
    const entries = [
      { id: '1', text: 'a', state: 'new' as WordState },
      { id: '2', text: 'b', state: 'level3' as WordState },
      { id: '3', text: 'c', state: 'ignored' as WordState },
    ];
    const ankiStates = new Map([
      ['a', anki(2, 25)], // Mature → known: upgrades new
      ['b', anki(2, 25)], // Mature → known: upgrades level3
      ['c', anki(2, 25)], // ignored: skipped
    ]);
    const updates = reconcileAnkiStates(entries, ankiStates);
    expect(updates).toHaveLength(2);
    expect(updates.find((u) => u.id === '1')?.newState).toBe('known');
    expect(updates.find((u) => u.id === '2')?.newState).toBe('known');
    expect(updates.find((u) => u.id === '3')).toBeUndefined();
  });
});

describe('findNewAnkiWords', () => {
  const ankiWord = (type: number, interval: number) => ({
    type,
    interval,
    sentence: 'Die hond blaf.',
    translation: 'The dog barks.',
  });

  it('does not import a word that lector has in another spelling of the same key', () => {
    activeLanguage.code = 'vi';
    const existing = [{ text: 'hòa' }];
    const ankiStates = new Map([['hoà', ankiWord(2, 25)]]);
    expect(findNewAnkiWords(existing, ankiStates)).toHaveLength(0);
  });

  it('returns words in Anki that are absent from lector', () => {
    const existing = [{ text: 'kat' }];
    const ankiStates = new Map([
      ['kat', ankiWord(2, 25)], // already in lector
      ['hond', ankiWord(2, 25)], // not in lector
    ]);
    const result = findNewAnkiWords(existing, ankiStates);
    expect(result).toHaveLength(1);
    expect(result[0].text).toBe('hond');
    expect(result[0].state).toBe('known');
  });

  it('maps the Anki type to the correct state for new words (and skips New cards)', () => {
    const existing: { text: string }[] = [];
    const ankiStates = new Map([
      ['nuut', ankiWord(0, 0)], // New → skipped (not imported)
      ['leer', ankiWord(1, 0)], // Learning → level1
      ['jong', ankiWord(2, 10)], // Young → level4
      ['ryp', ankiWord(2, 25)], // Mature → known
    ]);
    const result = findNewAnkiWords(existing, ankiStates);
    expect(result.find((w) => w.text === 'nuut')).toBeUndefined();
    expect(result.find((w) => w.text === 'leer')?.state).toBe('level1');
    expect(result.find((w) => w.text === 'jong')?.state).toBe('level4');
    expect(result.find((w) => w.text === 'ryp')?.state).toBe('known');
    expect(result).toHaveLength(3);
  });

  it('does not import a word whose only Anki card is New', () => {
    const result = findNewAnkiWords([], new Map([['splinternuut', ankiWord(0, 0)]]));
    expect(result).toHaveLength(0);
  });

  it('returns empty when all Anki words already exist in lector', () => {
    const existing = [{ text: 'hond' }, { text: 'kat' }];
    const ankiStates = new Map([
      ['hond', ankiWord(2, 25)],
      ['kat', ankiWord(2, 30)],
    ]);
    expect(findNewAnkiWords(existing, ankiStates)).toHaveLength(0);
  });

  it('matches case-insensitively (existing entry "Hond" prevents import of "hond")', () => {
    const existing = [{ text: 'Hond' }];
    const ankiStates = new Map([['hond', ankiWord(2, 25)]]);
    expect(findNewAnkiWords(existing, ankiStates)).toHaveLength(0);
  });

  it('imports a word at the higher level that the word list has', () => {
    const result = findNewAnkiWords(
      [],
      new Map([['hond', ankiWord(1, 0)]]),
      new Map<string, WordState>([['hond', 'known']]),
    );
    expect(result.map((w) => w.state)).toEqual(['known']);
  });

  it('does not import a word that is ignored in the word list', () => {
    const result = findNewAnkiWords(
      [],
      new Map([['hond', ankiWord(2, 25)]]),
      new Map<string, WordState>([['hond', 'ignored']]),
    );
    expect(result).toHaveLength(0);
  });

  it('carries sentence and translation from the Anki card', () => {
    const existing: { text: string }[] = [];
    const ankiStates = new Map([
      [
        'boom',
        { type: 2, interval: 25, sentence: 'Die boom is groot.', translation: 'The tree is big.' },
      ],
    ]);
    const result = findNewAnkiWords(existing, ankiStates);
    expect(result[0].sentence).toBe('Die boom is groot.');
    expect(result[0].translation).toBe('The tree is big.');
  });
});
