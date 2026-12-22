import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { stemCandidates, vocabKeys } from './morphology';
import { LANGUAGES } from './registry';
import type { MorphologyConfig } from './types';

const ko = LANGUAGES.ko.morphology as MorphologyConfig;

function keys(word: string, config: MorphologyConfig = ko): string[] {
  return stemCandidates(word, config).map((c) => c.key);
}

describe('stemCandidates', () => {
  it('peels one postposition off a noun', () => {
    expect(keys('도서관에서')).toContain('도서관');
    expect(keys('학생이')).toContain('학생');
    expect(keys('것을')).toContain('것');
  });

  it('takes the longest postposition first at each step', () => {
    // 에게서 and 에 both end 학생에게서, and only 학생 is the word.
    expect(keys('학생에게서')[0]).toBe('학생');
  });

  it('peels a stack, shallow before deep', () => {
    const all = keys('도서관에서는');
    expect(all[0]).toBe('도서관에서');
    expect(all).toContain('도서관');
    expect(all.indexOf('도서관에서')).toBeLessThan(all.indexOf('도서관'));
  });

  it('stops at maxClitics', () => {
    // 은, 에서, 의 would be three peels to reach 도서관.
    expect(keys('도서관의에서은')).not.toContain('도서관');
  });

  it('leaves a one-syllable stem, which Korean needs', () => {
    expect(keys('집에')).toContain('집');
    expect(keys('눈은')).toContain('눈');
  });

  it('never proposes an empty key', () => {
    // A bare postposition peels to nothing, and minStem is what stops it.
    expect(keys('은')).toEqual([]);
    for (const word of ['에서', '이다', '입니다', '들', '도서관에서는']) {
      expect(keys(word).every((key) => key.length > 0)).toBe(true);
    }
  });

  it('appends the citation suffix after an ending, not after a postposition', () => {
    // 좋아하지 is the stem 좋아하 plus 지, and 좋아하다 is the entry.
    expect(keys('좋아하지')).toContain('좋아하다');
    // 도서관에서 is a finished word plus a postposition, so no 다 is appended.
    expect(keys('도서관에서')).not.toContain('도서관다');
  });

  it('resolves the copula on a noun', () => {
    expect(keys('사람입니다')).toContain('사람');
    expect(keys('사람이에요')).toContain('사람');
    expect(keys('사람이야')).toContain('사람');
  });

  it('proposes postpositions before endings', () => {
    // 은 is both a postposition and an adnominal ending, so 좋은 offers the bare
    // 좋 and 좋다 both. The postposition reading comes first, and the caller is
    // what decides.
    const all = keys('좋은');
    expect(all).toContain('좋');
    expect(all).toContain('좋다');
    expect(all.indexOf('좋')).toBeLessThan(all.indexOf('좋다'));
  });

  it('proposes each key once', () => {
    const all = keys('학생이나');
    expect(new Set(all).size).toBe(all.length);
  });

  it('appends nothing for a pack that declares no endings', () => {
    const noEndings: MorphologyConfig = { clitics: ['에'], maxClitics: 1, minStem: 1 };
    expect(keys('집에', noEndings)).toEqual(['집']);
  });

  it('resolves the plural under a postposition', () => {
    expect(keys('학생들은')).toContain('학생');
  });

  it('records what it peeled, innermost first', () => {
    const stacked = stemCandidates('도서관에서는', ko);
    expect(stacked[0].peeled).toEqual(['는']);
    expect(stacked.find((c) => c.key === '도서관')?.peeled).toEqual(['는', '에서']);
  });
});

const id = LANGUAGES.id.morphology as MorphologyConfig;

describe('Indonesian stemCandidates', () => {
  it('peels a possessive clitic', () => {
    expect(keys('namanya', id)).toContain('nama');
    expect(keys('bukuku', id)).toContain('buku');
  });

  it('peels a voice prefix', () => {
    expect(keys('membeli', id)).toContain('beli');
    expect(keys('bertahan', id)).toContain('tahan');
    expect(keys('mengalami', id)).toContain('alami');
  });

  it('peels a clitic then a prefix', () => {
    expect(keys('membelinya', id)).toContain('beli');
  });

  it('takes the longest prefix first', () => {
    expect(keys('mengalami', id)[0]).toBe('alami');
  });
});

const tl = LANGUAGES.tl.morphology as MorphologyConfig;

describe('Tagalog stemCandidates', () => {
  it('removes the linker after n and after a vowel', () => {
    expect(keys('bayang', tl)[0]).toBe('bayan');
    expect(keys('magandang', tl)).toContain('maganda');
  });

  it('peels a contracted particle', () => {
    expect(keys("ako'y", tl)).toContain('ako');
    expect(keys("bata't", tl)).toContain('bata');
  });

  it('peels an affix that keeps the root whole', () => {
    expect(keys('pinakamalapit', tl)).toContain('malapit');
    expect(keys('paglipat', tl)).toContain('lipat');
  });

  it('leaves no prefix stem below minPrefixStem', () => {
    expect(keys('pagiging', tl)).not.toContain('igi');
  });
});

const italianMorph = LANGUAGES.it.morphology as MorphologyConfig;

describe('Italian stemCandidates', () => {
  it('peels an article elision from the content word', () => {
    expect(keys("l'italiano", italianMorph)).toContain('italiano');
    expect(keys("un'amica", italianMorph)).toContain('amica');
    expect(keys("dell'acqua", italianMorph)).toContain('acqua');
  });

  it('takes the longest elision prefix first', () => {
    expect(keys("dell'acqua", italianMorph)[0]).toBe('acqua');
    expect(keys("dell'acqua", italianMorph)).not.toContain("ell'acqua");
  });

  it('peels a clitic elision from a verb', () => {
    expect(keys("gliel'ho", italianMorph)).toContain('ho');
    expect(keys("c'è", italianMorph)).toContain('è');
    expect(keys("dov'è", italianMorph)).toContain('è');
    expect(keys("cos'è", italianMorph)).toContain('è');
  });
});

const arabicMorph = LANGUAGES.ar.morphology as MorphologyConfig;

describe('Arabic stemCandidates (#253)', () => {
  it('peels one proclitic', () => {
    expect(keys('وكتاب', arabicMorph)).toContain('كتاب');
    expect(keys('بقلم', arabicMorph)).toContain('قلم');
    expect(keys('الكتاب', arabicMorph)).toContain('كتاب');
  });

  it('peels a stack of three proclitics', () => {
    // و + ب + ال + قلم. This is the case a one-pass peel cannot reach: it
    // answers بالقلم, which is not a key.
    expect(keys('وبالقلم', arabicMorph)).toContain('قلم');
  });

  it('peels the fused لل, which is ل + ال with the alef elided', () => {
    expect(keys('للمدرسة', arabicMorph)).toContain('مدرسة');
    expect(keys('وللمدرسة', arabicMorph)).toContain('مدرسة');
  });

  it('peels a pronoun enclitic', () => {
    expect(keys('كتابه', arabicMorph)).toContain('كتاب');
    expect(keys('كتابها', arabicMorph)).toContain('كتاب');
    expect(keys('بيتنا', arabicMorph)).toContain('بيت');
  });

  it('peels an enclitic and a proclitic together', () => {
    expect(keys('وكتابه', arabicMorph)).toContain('كتاب');
    expect(keys('بكتابها', arabicMorph)).toContain('كتاب');
  });

  it('offers the shallowest peel first', () => {
    // Least work to explain wins, so a reader is told "و form of" before it is
    // told "و + ب + ال form of".
    const candidates = keys('وبالقلم', arabicMorph);
    expect(candidates.indexOf('بالقلم')).toBeLessThan(candidates.indexOf('قلم'));
  });

  it('leaves a two-letter stem, which a three-letter floor would refuse', () => {
    // The commonest shape in the language: a proclitic on a function word.
    expect(keys('وهو', arabicMorph)).toContain('هو');
    expect(keys('ومن', arabicMorph)).toContain('من');
    expect(keys('ففي', arabicMorph)).toContain('في');
    expect(keys('بكل', arabicMorph)).toContain('كل');
  });

  it('never peels a stem below two letters', () => {
    for (const key of keys('في', arabicMorph)) expect(key.length).toBeGreaterThanOrEqual(2);
    for (const key of keys('وفي', arabicMorph)) expect(key.length).toBeGreaterThanOrEqual(2);
  });
});

describe('Scottish Gaelic mutations', () => {
  const gdMorph = LANGUAGES.gd.morphology as MorphologyConfig;

  it('undoes lenition at the front of the word', () => {
    expect(keys('bhean', gdMorph)).toContain('bean');
    expect(keys('chù', gdMorph)).toContain('cù');
    expect(keys('fhear', gdMorph)).toContain('fear');
    expect(keys('mhàthair', gdMorph)).toContain('màthair');
  });

  it('peels h- and t- prothesis', () => {
    expect(keys('h-obair', gdMorph)).toContain('obair');
    expect(keys('t-ainm', gdMorph)).toContain('ainm');
    expect(keys('t-sùil', gdMorph)).toContain('sùil');
  });

  it('peels n- and the elided particles, then undoes lenition', () => {
    expect(keys('n-athair', gdMorph)).toContain('athair');
    expect(keys("m'athair", gdMorph)).toContain('athair');
    expect(keys("dh'òl", gdMorph)).toContain('òl');
    expect(keys("b'fheàrr", gdMorph)).toEqual(['fheàrr', 'feàrr']);
    const hit = stemCandidates("d'fhàg", gdMorph).find((c) => c.key === 'fàg');
    expect(hit?.peeled).toEqual(["d'", 'lenited']);
  });

  it('names the mutation with the label of the rule', () => {
    const hit = stemCandidates('bhean', gdMorph).find((c) => c.key === 'bean');
    expect(hit?.peeled).toEqual(['lenited']);
  });

  it('records the surface start for a rule that has no label', () => {
    const bare: MorphologyConfig = {
      clitics: [],
      maxClitics: 0,
      minStem: 2,
      mutations: [{ from: 'bh', to: 'b' }],
    };
    expect(stemCandidates('bhean', bare)).toEqual([{ key: 'bean', peeled: ['bh'] }]);
  });

  it('does not propose a mutation when the surface is already the lemma', () => {
    expect(keys('bean', gdMorph)).toEqual([]);
  });

  it('still proposes a mutation for a word that is also a headword', () => {
    // tha is the copula. The lookup tries the exact key first, so this
    // proposal must not run until that miss. The function only proposes.
    expect(keys('tha', gdMorph)).toContain('ta');
  });
});

const hebrewMorph = LANGUAGES.hbo.morphology as MorphologyConfig;

describe('Biblical Hebrew stemCandidates (#255)', () => {
  it('peels one proclitic', () => {
    expect(keys('והארץ', hebrewMorph)).toContain('הארץ');
    expect(keys('השמים', hebrewMorph)).toContain('שמים');
    expect(keys('בראשית', hebrewMorph)).toContain('ראשית');
  });

  it('peels a stack of prefixes', () => {
    expect(keys('ובשמים', hebrewMorph)).toContain('שמים');
    expect(keys('והשמים', hebrewMorph)).toContain('שמים');
  });

  it('peels a possessive suffix', () => {
    // The peeler does not restore final forms. ארצו loses ו and leaves
    // medial tzadi. Lookup still reaches ארץ via hebrewLooseKey aliases.
    expect(keys('ארצו', hebrewMorph)).toContain('ארצ');
    expect(keys('דברי', hebrewMorph)).toContain('דבר');
  });

  it('never peels a stem below two letters', () => {
    for (const key of keys('כי', hebrewMorph)) expect(key.length).toBeGreaterThanOrEqual(2);
    for (const key of keys('וכי', hebrewMorph)) expect(key.length).toBeGreaterThanOrEqual(2);
  });
});

describe('maxPrefixes defaults to one pass', () => {
  it('does not stack prefixes for a pack that never asked to', () => {
    // id peels ONE voice prefix. `memberi` must not lose `mem` and then `beri`'s
    // own leading `ber`, which stacking would do.
    expect(LANGUAGES.id.morphology?.maxPrefixes).toBeUndefined();
    expect(keys('memberikan', id)).toContain('berikan');
    expect(keys('memberikan', id)).not.toContain('ikan');
  });
});

describe('Hebrew prefixes run first', () => {
  const hebrewMorph = LANGUAGES.he.morphology as MorphologyConfig;

  it('tries a prefix peel before a clitic peel of the same depth', () => {
    const candidates = stemCandidates('שאתה', hebrewMorph);
    expect(candidates[0]).toEqual({ key: 'אתה', peeled: ['ש'] });
    expect(candidates.findIndex((c) => c.key === 'שאת')).toBeGreaterThan(0);
  });

  it('stacks up to three prefixes', () => {
    expect(keys('ומהבית', hebrewMorph)).toContain('בית');
  });

  it('tries one clitic peel before a stack of two prefixes', () => {
    const candidates = stemCandidates('שולחנו', hebrewMorph);
    const oneClitic = candidates.findIndex((c) => c.key === 'שולחנ');
    const twoPrefixes = candidates.findIndex((c) => c.key === 'לחנו');
    expect(oneClitic).toBeGreaterThanOrEqual(0);
    expect(twoPrefixes).toBeGreaterThan(oneClitic);
  });

  it('leaves the default order alone for a pack that never asked', () => {
    expect(LANGUAGES.ar.morphology?.prefixesFirst).toBeUndefined();
  });
});

describe('vocabKeys', () => {
  it('puts the folded surface first, then the peeled stem', () => {
    expect(vocabKeys("l'acqua", LANGUAGES.it)).toEqual(["l'acqua", 'acqua']);
  });

  it('is just the folded word when the pack has no morphology', () => {
    expect(vocabKeys("l'eau", LANGUAGES.fr)).toEqual(["l'eau"]);
  });

  it('does not treat an Indonesian prefix peel as the same spelling', () => {
    expect(vocabKeys('membeli', LANGUAGES.id)).toEqual(['membeli']);
  });
});

describe('English suffix rules and irregular forms (#587)', () => {
  const en = LANGUAGES.en.morphology as MorphologyConfig;

  // A small dictionary, and the irregular rows that the builder merges into the
  // inflections table. `hop`, `us`, `ly` and `bigg` are traps: a wrong rule order
  // would answer them.
  const HEADWORDS = new Set([
    'walk',
    'big',
    'happy',
    'go',
    'be',
    'hope',
    'hop',
    'stop',
    'use',
    'us',
    'lie',
    'ly',
    'city',
    'box',
    'make',
    'visit',
    'simple',
    'nice',
    'do',
    'bigger',
    'news',
    'during',
  ]);
  const IRREGULAR = new Map(
    readFileSync(path.join(__dirname, '../scripts/languages/en/irregular-forms-en.tsv'), 'utf8')
      .split('\n')
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => line.split('\t') as [string, string]),
  );

  /** The runtime order: an exact key, then the inflections table, then the rules. */
  function resolve(word: string): string | null {
    if (HEADWORDS.has(word)) return word;
    const irregular = IRREGULAR.get(word);
    if (irregular && HEADWORDS.has(irregular)) return irregular;
    for (const { key } of stemCandidates(word, en)) {
      if (HEADWORDS.has(key)) return key;
      const viaTable = IRREGULAR.get(key);
      if (viaTable && HEADWORDS.has(viaTable)) return viaTable;
    }
    return null;
  }

  it('resolves the regular forms', () => {
    expect(resolve('walked')).toBe('walk');
    expect(resolve('walking')).toBe('walk');
    expect(resolve('walks')).toBe('walk');
    expect(resolve('bigger')).toBe('bigger');
    expect(resolve('biggest')).toBe('big');
    expect(resolve('happily')).toBe('happy');
    expect(resolve('happier')).toBe('happy');
    expect(resolve('cities')).toBe('city');
    expect(resolve('boxes')).toBe('box');
    expect(resolve('simply')).toBe('simple');
    expect(resolve('nicer')).toBe('nice');
  });

  it('follows the English spelling rules', () => {
    // A silent e comes back before the bare stem.
    expect(resolve('hoping')).toBe('hope');
    expect(resolve('hoped')).toBe('hope');
    expect(resolve('making')).toBe('make');
    // A doubled consonant loses one copy.
    expect(resolve('hopping')).toBe('hop');
    expect(resolve('stopped')).toBe('stop');
    // A stem that is not a key keeps the bare form.
    expect(resolve('visiting')).toBe('visit');
    // The shortest suffix goes first.
    expect(resolve('uses')).toBe('use');
    expect(resolve('lies')).toBe('lie');
  });

  it('resolves the irregular forms through the table', () => {
    expect(resolve('went')).toBe('go');
    expect(resolve('been')).toBe('be');
    expect(resolve('was')).toBe('be');
    expect(resolve('did')).toBe('do');
  });

  it('splits the contractions', () => {
    expect(resolve("don't")).toBe('do');
    expect(resolve("can't")).toBe(null); // `can` is not in this small dictionary
    expect(IRREGULAR.get("can't")).toBe('can');
    expect(IRREGULAR.get("won't")).toBe('will');
  });

  it('never lets a generated form displace a real headword', () => {
    // `bigger` is its own headword here, so the rule must not answer `big`.
    for (const word of HEADWORDS) expect(resolve(word)).toBe(word);
    expect(resolve('news')).toBe('news');
    expect(resolve('during')).toBe('during');
  });

  it('keeps each irregular row to one form', () => {
    const forms = readFileSync(
      path.join(__dirname, '../scripts/languages/en/irregular-forms-en.tsv'),
      'utf8',
    )
      .split('\n')
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => line.split('\t')[0]);
    expect(forms.length).toBe(new Set(forms).size);
    expect(forms.length).toBeGreaterThan(200);
  });
});
