import '../test-guard';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'fs';
import path from 'path';
import { db } from '../db';
import { invalidateDictionaryCache } from '../lib/dictionary-db';
import { makeDictionaryRoutes } from './dictionary';

// The lookup route against the dictionaries that ship. The files are not in
// git. `scripts/ci/fetch-dicts.sh` downloads them into `data/` at the repo
// root, and the CI job `api-tests` runs that script before this file.
//
// The language specs in e2e/ made these lookups through a browser before. The
// other `dictionary-db.<lang>.test.ts` files build a small fixture. A fixture
// cannot show that the published dictionary holds a word, so this file reads
// the real one.
//
// A language without its file is skipped on a developer machine. In CI the
// first test fails when a file is absent, so CI cannot skip a language.

const DICT_DIR = path.resolve(import.meta.dir, '..', '..', '..', 'data');
const USER = 'real-dictionary-user';
const previousDictDir = process.env.DICT_DIR;

interface Check {
  /** The word that the test looks up. */
  word: string;
  /** The headword of the entry. */
  is?: string;
  /** Text in the headword of the entry. */
  isLike?: RegExp;
  /** The lemma that the entry names. */
  stem?: string;
  /** The lemma and its label. */
  lemmaInfo?: { stem: string; label: string };
  /** The lemma when the entry names one, and the headword when it does not. */
  resolvesTo?: string;
  /** Text in the senses of the entry. */
  senses?: string | RegExp;
  /** Text in a sense, a lemma or a headword of the entry. */
  entry?: string | RegExp;
  /** The full pronunciation. */
  ipa?: string;
  /** Text in the pronunciation. */
  ipaHas?: string;
}

// A form such as huset holds the text of its lemma, so a match on the entry
// text passes for any hit. Those rows also assert the gloss that names the
// lemma.
const CHECKS: Record<string, Check[]> = {
  pl: [
    // The dictionary holds a common case form as its own entry. The gloss of
    // that entry names the lemma, and the entry has no lemmaInfo.
    {
      word: 'książkę',
      is: 'książkę',
      senses: 'książka',
      entry: 'accusative singular of',
      ipaHas: '/ˈkɕɔw̃ʂ.kɛ/',
    },
    { word: 'nodze', is: 'nodze', senses: 'noga' },
    { word: 'mieście', is: 'mieście', senses: 'miasto' },
    // A form with no entry resolves through the inflections table. The stem of
    // pies changes, so no affix rule finds it.
    { word: 'psowi', stem: 'pies', senses: 'dog' },
    // The default Unicode case fold is correct for Polish.
    { word: 'ŻÓŁW', is: 'żółw' },
    // The two verbs of an aspect pair are separate entries.
    { word: 'robić', is: 'robić' },
    { word: 'zrobić', is: 'zrobić' },
  ],
  cs: [
    {
      word: 'knihu',
      is: 'knihu',
      senses: 'kniha',
      entry: 'accusative singular of',
      // Czech entries use square brackets, and Polish entries use slashes.
      ipaHas: '[ˈkɲɪɦu]',
    },
    { word: 'městě', is: 'městě', senses: 'město' },
    { word: 'psovi', is: 'psovi', senses: 'pes' },
    // The long vowel of kůň becomes short, so no affix rule finds the lemma.
    { word: 'koňmi', stem: 'kůň', senses: 'horse' },
    { word: 'KŮŇ', is: 'kůň' },
    // The vowel length changes the meaning, so the fold must keep the acute.
    { word: 'byt', senses: 'apartment' },
    { word: 'být', senses: 'to be' },
    { word: 'dělat', is: 'dělat' },
    { word: 'udělat', is: 'udělat' },
  ],
  he: [
    { word: 'כֶּלֶב', is: 'כלב', ipaHas: 'kélev', senses: /dog/i },
    // The old spec matched the entry text, which the word itself satisfies.
    // The stem is the fact: the lookup peels two prefixes and the plural.
    { word: 'והכלבים', entry: /כלב/, stem: 'כלב' },
    { word: 'צה"ל', is: 'צה״ל' },
    { word: 'ספר', ipaHas: 'séfer' },
  ],
  gd: [
    { word: 'duine', is: 'duine', senses: 'person' },
    // dhuine is not a headword. The mutation map removes the lenition.
    {
      word: 'dhuine',
      is: 'dhuine',
      lemmaInfo: { stem: 'duine', label: 'lenited form of' },
      senses: 'person',
    },
    { word: 'taigh', senses: 'house' },
  ],
  el: [
    { word: 'βιβλίο', is: 'βιβλίο', senses: /book/i },
    { word: 'σπίτι', is: 'σπίτι' },
  ],
  eo: [
    { word: 'ĝardeno', is: 'ĝardeno', senses: 'garden', ipa: '/d͡ʒarˈdeno/' },
    // The x-system digraphs fold to the letters with a circumflex.
    { word: 'gxardeno', is: 'ĝardeno', ipa: '/d͡ʒarˈdeno/' },
    // The pronunciation is that of the form in the text, not that of the lemma.
    { word: 'gxardenon', is: 'ĝardenon', ipa: '/d͡ʒarˈdenon/' },
    // The analyzer resolves a derived word that the dictionary does not list.
    { word: 'futbalisto', lemmaInfo: { stem: 'futbalo', label: '-ist- form of' } },
  ],
  nb: [
    { word: 'bok', is: 'bok', senses: /book/i },
    { word: 'huset', entry: /hus/, senses: 'singular of hus' },
    { word: 'BJØRN', is: 'bjørn' },
  ],
  fi: [
    { word: 'kirja', is: 'kirja', senses: /book/i },
    { word: 'kirjan', entry: /kirja/i, senses: 'singular of kirja' },
    { word: 'PÄIVÄ', is: 'päivä' },
  ],
  tl: [
    { word: 'bahay', is: 'bahay', senses: 'house' },
    {
      word: 'magandang',
      lemmaInfo: { stem: 'maganda', label: 'linker form of' },
      senses: 'beautiful',
    },
    // Each of these forms is also a rare homograph, which must not answer first.
    { word: 'isang', stem: 'isa', senses: 'one' },
    { word: 'bagong', stem: 'bago', senses: 'new' },
    { word: 'mali', senses: 'wrong' },
    { word: 'nakikita', stem: 'makita' },
    { word: 'batà', senses: 'child' },
  ],
  vi: [
    { word: 'học sinh', is: 'học sinh', senses: 'student' },
    { word: 'hoà bình', senses: 'peace' },
    { word: 'hòa bình', senses: 'peace' },
    { word: 'lý do', stem: 'lí do', senses: 'reason' },
    // Each of these words is also a rare noun, which must not come first.
    { word: 'là', senses: 'to be' },
    { word: 'của', senses: 'of' },
    { word: 'tôi', senses: 'I' },
  ],
  tr: [
    // A capital İ folds to i, and a capital I folds to ı. The two letters stay
    // apart, so ılık and ilik are separate entries.
    { word: 'İyi', is: 'iyi' },
    { word: 'ILIK', is: 'ılık' },
    { word: 'İLİK', is: 'ilik' },
    // A noun with a plural, a possessive and a case suffix resolves to its lemma.
    { word: 'evlerimizden', stem: 'ev' },
    { word: 'gidiyorum', stem: 'gitmek' },
    // The default case fold gives "işik", and the dictionary has no such word.
    { word: 'Işık', senses: 'light' },
  ],
  sv: [
    { word: 'bok', is: 'bok', senses: /book|beech/i },
    { word: 'huset', entry: /hus/, senses: 'singular of hus' },
    { word: 'BJÖRN', is: 'björn' },
  ],
  uk: [
    // The headwords use the ASCII apostrophe. Text arrives with other marks.
    { word: "п'ять", is: "п'ять", senses: 'five' },
    { word: 'п’ять', is: "п'ять" },
    { word: 'пʼять', is: "п'ять" },
    { word: "П'ЯТЬ", is: "п'ять" },
    // The Russian dictionary gives only "like that" for this word.
    { word: 'Так', is: 'так', senses: 'yes' },
    { word: 'п’ятницями', stem: "п'ятниця" },
    // The letter ґ is outside the contiguous Cyrillic range.
    { word: 'ґрунт', is: 'ґрунт' },
  ],
  hu: [
    { word: 'ház', is: 'ház', senses: /house|home/i },
    { word: 'könyvet', entry: /könyv/i, senses: 'singular of könyv' },
    { word: 'HÁZ', is: 'ház' },
  ],
  id: [
    { word: 'buku', is: 'buku', senses: 'book' },
    { word: 'membeli', is: 'membeli' },
    { word: 'Buku', is: 'buku' },
  ],
  la: [
    { word: 'partes', isLike: /part/i, senses: 'plural of pars' },
    { word: 'amō', is: 'amo', entry: /love/i },
    { word: 'GALLIA', is: 'gallia' },
  ],
  hi: [
    { word: 'किताब', is: 'किताब', senses: 'book' },
    { word: 'पानी', is: 'पानी' },
  ],
  hbo: [
    { word: 'בְּרֵאשִׁית', senses: /beginning/i },
    { word: 'בָּרָא', senses: /create/i },
    // The lookup resolves the second word of a pair that a maqaf joins.
    { word: 'גַם־שְׁנֵיהֶם', is: 'שניהם' },
  ],
  it: [
    // The dictionary holds no l'italiano, so the lookup peels the article.
    { word: "l'italiano", stem: 'italiano', resolvesTo: 'italiano' },
    { word: 'l’italiano', resolvesTo: 'italiano' },
    { word: "C'è" },
  ],
};

const LANGUAGES = Object.keys(CHECKS);
const hasDictionary = (language: string) =>
  fs.existsSync(path.join(DICT_DIR, `dictionary-${language}.db`));

interface Entry {
  word: string;
  ipa?: string;
  senses: Array<{ partOfSpeech: string; gloss: string }>;
  lemmaInfo?: { stem: string; label: string };
  source?: string;
}

const app = makeDictionaryRoutes(() => USER);

async function lookup(word: string, language: string): Promise<Entry | null> {
  const response = await app.request(
    `/lookup?word=${encodeURIComponent(word)}&language=${language}`,
  );
  expect(response.status).toBe(200);
  return ((await response.json()) as { entry: Entry | null }).entry;
}

function expectText(actual: string, expected: string | RegExp, label: string) {
  if (typeof expected === 'string') expect(actual, label).toContain(expected);
  else expect(actual, label).toMatch(expected);
}

function useRealDictionaries() {
  process.env.DICT_DIR = DICT_DIR;
  for (const language of LANGUAGES) invalidateDictionaryCache(language);
}

function restoreDictionaries() {
  if (previousDictDir === undefined) delete process.env.DICT_DIR;
  else process.env.DICT_DIR = previousDictDir;
  // The fixture tests of other files must not read a real dictionary.
  for (const language of LANGUAGES) invalidateDictionaryCache(language);
  db.prepare('DELETE FROM dailyStats WHERE userId = ?').run(USER);
}

describe('lookup route against the real dictionaries', () => {
  beforeAll(useRealDictionaries);
  afterAll(restoreDictionaries);

  test.skipIf(!process.env.CI)('CI has the dictionary of each language', () => {
    expect(LANGUAGES.filter((language) => !hasDictionary(language))).toEqual([]);
  });

  for (const language of LANGUAGES) {
    describe.skipIf(!hasDictionary(language))(language, () => {
      test.each(CHECKS[language])('$word', async (check) => {
        const entry = await lookup(check.word, language);
        const label = `${language} ${check.word}`;
        expect(entry, label).not.toBeNull();
        if (!entry) return;
        // The reader shows the "on-device" badge for this source.
        expect(entry.source, label).toBe('dict');
        expect(entry.senses.length, label).toBeGreaterThan(0);

        if (check.is !== undefined) expect(entry.word, label).toBe(check.is);
        if (check.isLike !== undefined) expect(entry.word, label).toMatch(check.isLike);
        if (check.stem !== undefined) expect(entry.lemmaInfo?.stem, label).toBe(check.stem);
        if (check.lemmaInfo) expect(entry.lemmaInfo, label).toEqual(check.lemmaInfo);
        if (check.resolvesTo !== undefined) {
          expect(entry.lemmaInfo?.stem ?? entry.word, label).toBe(check.resolvesTo);
        }
        if (check.senses !== undefined) {
          expectText(JSON.stringify(entry.senses), check.senses, label);
        }
        if (check.entry !== undefined) expectText(JSON.stringify(entry), check.entry, label);
        if (check.ipa !== undefined) expect(entry.ipa, label).toBe(check.ipa);
        if (check.ipaHas !== undefined) expect(entry.ipa ?? '', label).toContain(check.ipaHas);
      });
    });
  }

  // क with a separate nukta and the precomposed क़ are one key after NFC.
  test.skipIf(!hasDictionary('hi'))('hi folds a separate nukta onto the same key', async () => {
    const decomposed = await lookup('क\u093C', 'hi');
    const composed = await lookup('क़', 'hi');
    expect(composed?.word).toBe('क़');
    expect(decomposed?.word).toBe(composed?.word);
  });
});
