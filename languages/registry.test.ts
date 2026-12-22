import { describe, it, expect } from 'vitest';
import { getAllLanguages, isValidLanguageCode, LANGUAGES } from './registry';
import { foldWord } from './text';

// Pronunciation-capability conformance (#307 §3.2). The type system can't
// express "ttsCode is required iff the pack declares the google engine", so
// this guards the seam every consumer dispatches on: the tts route (engine
// choice), the client speak() (fallback rules), and the speaker UI (absent
// itself on 'none').
describe('registry pronunciation conformance', () => {
  it('every pack declares a valid audio capability', () => {
    for (const lang of getAllLanguages()) {
      const { audio } = lang.pronunciation;
      if (audio === 'none') continue;
      expect(audio.length, `${lang.code} audio list must not be empty`).toBeGreaterThan(0);
      for (const engine of audio) {
        expect(['google', 'espeak'], `${lang.code} engine ${engine}`).toContain(engine);
      }
    }
  });

  it('packs declaring the google engine carry the Google voice fields', () => {
    for (const lang of getAllLanguages()) {
      const { audio } = lang.pronunciation;
      if (audio !== 'none' && audio.includes('google')) {
        expect(lang.ttsCode, `${lang.code} needs ttsCode for Google TTS`).toBeTruthy();
        expect(lang.ttsVoice, `${lang.code} needs ttsVoice for Google TTS`).toBeTruthy();
      }
    }
  });

  it('koine greek is audio-none with no voice fields (first no-audio pack)', () => {
    const grc = LANGUAGES.grc;
    // Reconstructed/disputed pronunciation — nothing may speak it (#307 §3.2a):
    // the speaker UI absents itself rather than mis-speaking via a wrong voice.
    expect(grc.pronunciation.audio).toBe('none');
    expect(grc.ttsCode).toBeUndefined();
    expect(grc.ttsVoice).toBeUndefined();
    expect(grc.script.practiceLeniency).toBe('fold-marks');
    expect(grc.script.sentenceTerminators).toBe('.;·');
  });

  it('latin is audio-none with macron folding and no voice fields', () => {
    const la = LANGUAGES.la;
    expect(la.pronunciation.audio).toBe('none');
    expect(la.ttsCode).toBeUndefined();
    expect(la.ttsVoice).toBeUndefined();
    expect(la.tatoebaCode).toBe('lat');
    expect(la.script.bcp47).toBe('la');
    expect(la.script.kind).toBe('alpha-spaced');
    expect(la.script.hasCase).toBe(true);
    expect(la.script.practiceLeniency).toBe('fold-marks');
    expect(la.flag).toBe('\u{1F3DB}\u{FE0F}');
  });

  // A fold locale changes how every vocab and dictionary key is written, so it
  // must stay opt-in: one pack declares it, and the dictionary build mirrors
  // the same value in its tr profile.
  it('only the Turkish pack declares a case-fold locale', () => {
    const withLocale = getAllLanguages().filter((lang) => lang.script.caseFoldLocale);
    expect(withLocale.map((lang) => lang.code)).toEqual(['tr']);
    expect(LANGUAGES.tr.script.caseFoldLocale).toBe('tr');
    expect(LANGUAGES.tr.tatoebaCode).toBe('tur');
    expect(LANGUAGES.tr.script.hasCase).toBe(true);
  });

  // The apostrophe seam is the same kind of opt-in as the fold locale: it moves
  // a token boundary and changes how keys are written. uk (letter), it
  // (elision) and af (plural, #430) declare it; fr/nl still split. Every
  // variant the fold maps must also join, or a curly-apostrophe word would
  // tokenize as two words and then key as one.
  it('Afrikaans, English, Italian, Tagalog, Ukrainian and Scottish Gaelic join and fold the apostrophe; French and Dutch do not', () => {
    const withJoiners = getAllLanguages().filter((lang) => lang.script.extraJoiners);
    expect(withJoiners.map((lang) => lang.code)).toEqual([
      'af',
      'en',
      'gd',
      'hbo',
      'he',
      'it',
      'tl',
      'uk',
    ]);
    const withFold = getAllLanguages().filter((lang) => lang.script.foldApostrophes);
    expect(withFold.map((lang) => lang.code)).toEqual(['af', 'en', 'gd', 'it', 'tl', 'uk']);

    for (const code of ['af', 'en', 'gd', 'it', 'tl', 'uk'] as const) {
      const joiners = LANGUAGES[code].script.extraJoiners;
      expect(joiners).toContain("'");
      for (const variant of ['‘', '’', 'ʼ', 'ʹ', '`', '´']) {
        expect(joiners, `${code} variant ${variant} must join`).toContain(variant);
      }
    }
    expect(LANGUAGES.fr.script.extraJoiners).toBeUndefined();
    expect(LANGUAGES.fr.script.foldApostrophes).toBeUndefined();
    expect(LANGUAGES.nl.script.extraJoiners).toBeUndefined();
    expect(LANGUAGES.nl.script.foldApostrophes).toBeUndefined();
    expect(LANGUAGES.ru.script.extraJoiners).toBeUndefined();
    expect(LANGUAGES.ru.script.foldApostrophes).toBeUndefined();
  });

  // Polish and Czech are the control cases for both opt-in seams: each has
  // diacritics like tr and an apostrophe like uk, but needs neither flag. If a
  // later change makes one of them apply by default, this fails.
  it.each([
    ['pl', 'pol'],
    ['cs', 'ces'],
    ['id', 'ind'],
    ['sv', 'swe'],
    ['nb', 'nob'],
    ['fi', 'fin'],
    ['hu', 'hun'],
  ] as const)('%s declares no fold locale and no apostrophe seam', (code, tatoebaCode) => {
    const pack = LANGUAGES[code];
    expect(pack.script.caseFoldLocale).toBeUndefined();
    expect(pack.script.extraJoiners).toBeUndefined();
    expect(pack.script.foldApostrophes).toBeUndefined();
    expect(pack.script.extraWordChars).toBeUndefined();
    expect(pack.script.extraTokenPatterns).toBeUndefined();
    expect(pack.tatoebaCode).toBe(tatoebaCode);
    expect(pack.script.bcp47).toBe(code);
    expect(pack.script.hasCase).toBe(true);
    expect(pack.script.kind).toBe('alpha-spaced');
  });

  it('Finnish, Hungarian and Norwegian keep the Polish control-case seams and name their voices', () => {
    expect(LANGUAGES.fi.ttsCode).toBe('fi-FI');
    expect(LANGUAGES.fi.ttsVoice).toBe('fi-FI-Standard-B');
    expect(LANGUAGES.fi.pronunciation.audio).toEqual(['google']);
    expect(LANGUAGES.hu.ttsCode).toBe('hu-HU');
    expect(LANGUAGES.hu.ttsVoice).toBe('hu-HU-Standard-B');
    expect(LANGUAGES.hu.pronunciation.audio).toEqual(['google']);
    expect(LANGUAGES.nb.ttsCode).toBe('nb-NO');
    expect(LANGUAGES.nb.ttsVoice).toBe('nb-NO-Standard-A');
    expect(LANGUAGES.nb.pronunciation.audio).toEqual(['google']);
  });

  it('Biblical Hebrew is audio-none RTL with niqqud folding and no voice fields', () => {
    const hbo = LANGUAGES.hbo;
    expect(hbo.name).toBe('Biblical Hebrew');
    expect(hbo.code).toBe('hbo');
    expect(hbo.flag).toBe('\u{1F4DC}');
    expect(hbo.pronunciation.audio).toBe('none');
    expect(hbo.ttsCode).toBeUndefined();
    expect(hbo.ttsVoice).toBeUndefined();
    expect(hbo.tatoebaCode).toBe('hbo');
    expect(hbo.script.bcp47).toBe('hbo');
    expect(hbo.script.direction).toBe('rtl');
    expect(hbo.script.kind).toBe('alpha-spaced');
    expect(hbo.script.hasCase).toBe(false);
    expect(hbo.script.practiceLeniency).toBe('fold-marks');
    expect(hbo.script.sentenceTerminators).toBe('.!?׃');
    expect(hbo.script.extraJoiners).toBe('\u05BE');
    expect(hbo.morphology?.prefixes).toEqual(['ו', 'ה', 'ב', 'ל', 'כ', 'מ', 'ש']);
    expect(hbo.morphology?.maxPrefixes).toBe(3);
    expect(hbo.morphology?.minStem).toBe(2);
  });

  // Hebrew joins on the apostrophe for geresh (ג'ירפה) but keys it as ׳, so it
  // stays out of foldApostrophes, which maps every variant to ASCII '.
  it('Modern Hebrew is rtl, joins geresh and gershayim, and names its voice', () => {
    const pack = LANGUAGES.he;
    expect(pack.name).toBe('Hebrew');
    expect(pack.tatoebaCode).toBe('heb');
    expect(pack.ttsCode).toBe('he-IL');
    expect(pack.ttsVoice).toBe('he-IL-Standard-A');
    expect(pack.pronunciation.audio).toEqual(['google']);
    expect(pack.script.direction).toBe('rtl');
    expect(pack.script.hasCase).toBe(false);
    expect(pack.script.practiceLeniency).toBe('fold-marks');
    expect(pack.script.foldApostrophes).toBeUndefined();
    for (const mark of ["'", '’', '"', '”', '\u05F3', '\u05F4']) {
      expect(pack.script.extraJoiners, `he must join ${mark}`).toContain(mark);
    }
  });

  it('Modern Greek reuses the Koine script seams and stays a separate pack', () => {
    const pack = LANGUAGES.el;
    expect(pack.name).toBe('Greek');
    expect(pack.tatoebaCode).toBe('ell');
    expect(pack.script.bcp47).toBe('el');
    expect(pack.script.kind).toBe('alpha-spaced');
    expect(pack.script.hasCase).toBe(true);
    expect(pack.script.sentenceTerminators).toBe('.;·');
    expect(pack.script.practiceLeniency).toBe('fold-marks');
    expect(pack.ttsCode).toBe('el-GR');
    expect(pack.ttsVoice).toBe('el-GR-Standard-B');
    expect(pack.pronunciation.audio).toEqual(['google']);
    expect(LANGUAGES.grc.pronunciation.audio).toBe('none');
    expect(LANGUAGES.grc.name).toBe('Koine Greek');
    expect(LANGUAGES.grc.script.practiceLeniency).toBe('fold-marks');
  });

  it('Hindi is caseless Devanagari with no fold locale and no apostrophe seam', () => {
    const pack = LANGUAGES.hi;
    expect(pack.tatoebaCode).toBe('hin');
    expect(pack.script.bcp47).toBe('hi');
    expect(pack.script.kind).toBe('alpha-spaced');
    expect(pack.script.hasCase).toBe(false);
    expect(pack.script.direction).toBe('ltr');
    expect(pack.script.caseFoldLocale).toBeUndefined();
    expect(pack.script.extraJoiners).toBeUndefined();
    expect(pack.script.foldApostrophes).toBeUndefined();
    expect(pack.script.extraTokenPatterns).toBeUndefined();
    expect(pack.script.sentenceTerminators).toBe('.!?।॥');
    // ZWJ/ZWNJ sit inside some conjuncts. They are format characters, so the
    // engine needs them named; letters and marks are already word characters.
    expect(pack.script.extraWordChars).toBe('\u200C\u200D');
    expect(pack.ttsCode).toBe('hi-IN');
    expect(pack.ttsVoice).toBe('hi-IN-Standard-A');
    expect(pack.pronunciation.audio).toEqual(['google']);
  });

  it('Scottish Gaelic is espeak-voiced, joins the apostrophe, and undoes lenition', () => {
    const pack = LANGUAGES.gd;
    expect(pack.tatoebaCode).toBe('gla');
    expect(pack.script.bcp47).toBe('gd');
    expect(pack.script.kind).toBe('alpha-spaced');
    expect(pack.script.hasCase).toBe(true);
    expect(pack.script.foldApostrophes).toBe(true);
    expect(pack.pronunciation.audio).toEqual(['espeak']);
    expect(pack.ttsCode).toBeUndefined();
    expect(pack.ttsVoice).toBeUndefined();
    expect(pack.script.extraTokenPatterns?.length).toBeGreaterThan(0);
    expect(pack.canGloss).toBe(true);
    expect(pack.morphology?.prefixes).toEqual(['h-', 't-', 'n-', "dh'", "d'", "b'", "m'"]);
    expect(pack.morphology?.mutations).toContainEqual({ from: 'bh', to: 'b', label: 'lenited' });
  });

  it('Tagalog uses the Filipino voice and Tatoeba code', () => {
    const pack = LANGUAGES.tl;
    expect(pack.ttsCode).toBe('fil-PH');
    expect(pack.ttsVoice).toBe('fil-PH-Standard-A');
    expect(pack.pronunciation.audio).toEqual(['google']);
    expect(pack.tatoebaCode).toBe('tgl');
    expect(pack.script.bcp47).toBe('tl');
  });

  it('only Vietnamese joins syllables across a space', () => {
    const joined = getAllLanguages().filter((pack) => pack.script.spacedCompounds);
    expect(joined.map((pack) => pack.code)).toEqual(['vi']);
    expect(LANGUAGES.vi.ttsCode).toBe('vi-VN');
    expect(LANGUAGES.vi.tatoebaCode).toBe('vie');
  });

  it('esperanto is espeak-voiced with a rule-generated IPA gloss', () => {
    const eo = LANGUAGES.eo;
    expect(eo.pronunciation.audio).toEqual(['espeak']);
    expect(eo.pronunciation.gloss).toBe('ipa');
    expect(eo.tatoebaCode).toBe('epo');
    // No Google voice exists for Esperanto — the fields must stay absent so
    // nothing accidentally routes it at a Google or browser voice.
    expect(eo.ttsCode).toBeUndefined();
    expect(eo.ttsVoice).toBeUndefined();
  });

  it('English declares Google en-US voice, eng Tatoeba code, and apostrophe joining', () => {
    const en = LANGUAGES.en;
    expect(en.name).toBe('English');
    expect(en.native).toBe('English');
    expect(en.code).toBe('en');
    expect(en.tatoebaCode).toBe('eng');
    expect(en.ttsCode).toBe('en-US');
    expect(en.ttsVoice).toBe('en-US-Standard-C');
    expect(en.pronunciation.audio).toEqual(['google']);
    expect(en.script.bcp47).toBe('en');
    expect(en.script.direction).toBe('ltr');
    expect(en.script.kind).toBe('alpha-spaced');
    expect(en.script.hasCase).toBe(true);
    expect(en.script.foldApostrophes).toBe(true);
    expect(en.morphology?.clitics).toEqual(["'s", "'re", "'ve", "'ll", "'d", "'m", "n't"]);
  });
});

describe('gloss capability (#583)', () => {
  it('only the classical and constructed packs cannot gloss', () => {
    const cannot = getAllLanguages()
      .filter((lang) => !lang.canGloss)
      .map((lang) => lang.code)
      .sort();
    expect(cannot).toEqual(['eo', 'grc', 'hbo', 'la']);
  });
});

// A hidden pack (#585) is still a full registry pack. Rows stored in it must
// tokenize, export and restore, so only the pickers leave it out.
describe('registry with a hidden pack', () => {
  it('keeps the hidden English pack in the registry', () => {
    expect(LANGUAGES.en.availability).toBe('hidden');
    expect(isValidLanguageCode('en')).toBe(true);
    expect(getAllLanguages().map((lang) => lang.code)).toContain('en');
  });

  it('marks no other pack hidden', () => {
    for (const lang of getAllLanguages()) {
      if (lang.code === 'en') continue;
      expect(lang.availability ?? 'live', lang.code).toBe('live');
    }
  });
});

describe('English pack fixes', () => {
  it('the flag names the same variant as the voice', () => {
    expect(LANGUAGES.en.ttsCode).toBe('en-US');
    expect(LANGUAGES.en.flag).toBe('\u{1F1FA}\u{1F1F8}');
  });

  it('every stop word is already a folded key, contractions included', () => {
    for (const word of LANGUAGES.en.avoidWords) {
      expect(foldWord(word, LANGUAGES.en), word).toBe(word);
    }
    for (const word of ["can't", "won't", "i'm", "they're", "isn't", "let's"]) {
      expect(LANGUAGES.en.avoidWords.has(word), word).toBe(true);
    }
  });

  it('a curly-apostrophe contraction folds onto its stop word', () => {
    expect(LANGUAGES.en.avoidWords.has(foldWord('Can’t', LANGUAGES.en))).toBe(true);
  });
});
