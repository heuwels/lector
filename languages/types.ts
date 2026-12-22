// Shared language-registry types — the single source of truth for per-language
// config, imported by BOTH the Next client (src/) and the Hono API (api/) and
// shipped into the API image (see the Dockerfile `COPY languages` step).
//
// Adding a language = drop a `languages/<code>/manifest.ts` and register it in
// `languages/registry.ts`. Nothing else in this layer changes.

import type { LanguageCode } from './registry';

/**
 * How a language's script behaves in the reader/text model (#289).
 * This is the seam the multi-script languages (ru, grc, ko, zh, ja, ar, hbo)
 * plug into: tokenization, folding, sentence splitting, direction and fonts
 * all dispatch on this slice instead of hardcoded Latin assumptions.
 */
export interface ScriptConfig {
  /** BCP 47 tag, e.g. 'de', 'zh-Hans', 'ar' — feeds lang= attributes and Intl.* APIs. */
  bcp47: string;
  /** Reading direction of the script. */
  direction: 'ltr' | 'rtl';
  /**
   * Tokenizer dispatch class:
   * - 'alpha-spaced': whitespace-separated alphabetic scripts (Latin, Cyrillic,
   *   Greek, Arabic, Hebrew) — one Unicode-property engine covers all of them.
   * - 'hangul': spaced Korean (eojeol tokens; same engine, keep-all wrapping).
   * - 'cjk-unspaced': zh/ja — segmented by Intl.Segmenter word granularity
   *   (#289 Phase 4). Sentence splitting does not require whitespace after the
   *   terminator here, so set `sentenceTerminators` to the fullwidth set.
   */
  kind: 'alpha-spaced' | 'hangul' | 'cjk-unspaced';
  /** False for scripts with no letter case (ar, hbo, zh, ja, ko) — foldWord skips lowercasing. */
  hasCase: boolean;
  /**
   * Locale tag for case folding, when the default Unicode lowercasing is wrong
   * for the language. Only Turkic packs need it: tr/az write the dotted and
   * dotless i as separate letters, so `I` must fold to `ı` and `İ` to `i`,
   * where the default rules give `i` and `i` + U+0307. Omit for every other
   * pack — locale-insensitive folding keeps their keys byte-stable.
   */
  caseFoldLocale?: string;
  /** Sentence-ending characters; defaults to '.!?'. zh/ja '。．！？!?', ar '؟.!', grc '.;·'. */
  sentenceTerminators?: string;
  /** Extra characters allowed INSIDE a word beyond letters/marks (e.g. grc elision marks). */
  extraWordChars?: string;
  /**
   * Extra characters that JOIN two letter runs into one token, on top of the
   * built-in hyphens. A joiner differs from `extraWordChars`: it only counts
   * between two runs, never at a token edge, so it cannot swallow a quote mark.
   * Ukrainian needs it because the apostrophe is a letter of the word (п'ять).
   * Italian needs it because an elision is one written word (C'è, l'italiano).
   * French and Dutch still split on the same mark and must not set this.
   */
  extraJoiners?: string;
  /**
   * Fold every apostrophe variant (’ ʼ ‘ `) to ASCII ' in word keys. Set it
   * with `extraJoiners` whenever the apostrophe is part of the spelling: text
   * in the wild carries whichever variant an editor produced, but a key must
   * be one spelling, and kaikki writes Ukrainian and Italian headwords with
   * ASCII '.
   */
  foldApostrophes?: boolean;
  /**
   * One word can be several syllables with a space between them (vi: học sinh).
   * The word list of the lesson says which runs of syllables are one word.
   */
  spacedCompounds?: boolean;
  /**
   * Regex-source alternatives matched as whole tokens BEFORE the engine's word
   * pattern — pack-level token forms the generic engine can't express (af: the
   * <apostrophe>n article). Compiled with 'giu' flags.
   */
  extraTokenPatterns?: string[];
  /**
   * Phase 3 (#289): 'fold-marks' accepts mark-stripped practice answers.
   * Defaults to 'exact'.
   *
   * This says the POLICY, not the mark set. `foldForComparison` decides which
   * marks a given script may drop, and the sets differ: Greek drops every
   * combining mark, Arabic drops only its own diacritics. A new pack that sets
   * this must add its script's fold there — the Greek one is not a default that
   * travels, and for Arabic it graded two different words as equal (#253).
   */
  practiceLeniency?: 'exact' | 'fold-marks';
  /** Phase 1 (#289): per-script reading font class resolved in the reader. */
  fontClass?: string;
  /**
   * Reader typography this script reads best at (#570). Every field is
   * optional, and an absent field takes the app-wide default.
   *
   * This is the LOWEST of the three layers. A reader's own global setting beats
   * it, and a reader's per-language setting beats that. A pack states what the
   * script needs. It never overrules a person who stated a preference.
   *
   * Set a field only for a script whose default rendering is wrong, and say why
   * in the pack. Latin needs nothing.
   */
  prose?: ProseDefaults;
}

/**
 * Per-script reader typography defaults (#570).
 *
 * A pack sets only the fields its script needs. Read `ScriptConfig.prose` for
 * how these combine with a reader's own settings.
 */
export interface ProseDefaults {
  /** Body text size in CSS pixels. */
  fontSize?: number;
  /** Body text weight, 100 to 900. */
  fontWeight?: number;
  /** Letter spacing in em. A negative value tightens the text. */
  letterSpacing?: number;
  /** Line height as a multiple of the font size. */
  lineHeight?: number;
}

/** Server-side TTS engines a language can be spoken by (#307 §3.2). */
export type TtsEngine = 'google' | 'espeak';

/**
 * Pronunciation capability (#307 §3.2) — two orthogonal axes, because a
 * language can have BOTH a synthesized voice and a phonetic gloss (Esperanto:
 * eSpeak audio + rule-generated IPA), which a single mode union can't express.
 */
export interface PronunciationConfig {
  /**
   * Server TTS engines that can speak this language, ordered best-first — or
   * 'none' for languages where synthesized audio is wrong *on principle*
   * (disputed/reconstructed pronunciation: Koine Greek, Latin, Biblical
   * Hebrew…). On 'none' the speaker UI absents itself rather than silently
   * mis-speaking via a wrong-language browser voice. Browser TTS remains a
   * client-side concern layered on top ('google' languages only).
   */
  audio: readonly TtsEngine[] | 'none';
  /**
   * Rule-rendered phonetic gloss. 'ipa' = IPA is derivable from spelling by
   * rule (Esperanto: one-phoneme-per-letter + fixed penultimate stress), so
   * lookups can attach a pronunciation without TTS, dictionary data, or a
   * model.
   */
  gloss?: 'ipa';
  /**
   * Source of the per-word reading the reader prints ABOVE each word, as HTML
   * ruby (#289 4.4). Absent means the language gets no annotations.
   *
   * 'dictionary' reads `entries.ipa` from the on-device dictionary. zh stores
   * pinyin there (see `pronunciationSoundTags` in its build profile), which is
   * what a learner actually reads.
   *
   * 'analyser' asks a morphological analyser instead, per lesson, so the reading
   * follows the CONTEXT. Japanese needs that and Chinese does not. A dictionary
   * holds one reading per headword, and Japanese kanji do not work that way: 本
   * reads ほん in 本を読む and もと in 本を正す. A dictionary also has no headword
   * for an inflected form, so 読ん gets nothing at all. The analyser answers both
   * from the sentence it sits in. See api/src/lib/ja-morphology.ts.
   *
   * Deliberately opt-IN per pack, and today zh only. Two reasons to keep it
   * narrow:
   *
   * - Most packs store true IPA sparsely. af fills 2,213 of 15,686 entries, so
   *   the layer would annotate one word in seven and read as a fault.
   * - A phonemic script does not need it. Esperanto spelling already gives the
   *   pronunciation letter for letter, so `ˈdomo` above `domo` is noise. The
   *   layer earns its place where the script HIDES the reading: Han characters,
   *   and Japanese kanji when that pack lands.
   */
  annotation?: 'dictionary' | 'analyser';
  /**
   * Regex source. A word annotated ONLY when it matches. Absent means annotate
   * every word that has a reading.
   *
   * Japanese needs it and Chinese does not. An annotation exists to reveal a
   * reading the script hides, and kana hides nothing: を reads "o" and です
   * reads "desu", exactly as written. Worse, several single kana are also
   * archaic kanji-words in the dictionary, so looking one up returns an
   * unrelated reading. Measured on a first-lesson text, を came back as あく,
   * へ as ほう and ます as もうす. Printing that above a particle teaches an
   * error.
   *
   * So ja matches Han only, and a word with no kanji gets nothing. Every
   * Chinese word is Han, so zh leaves this unset and annotates all of them.
   */
  annotationRequires?: string;
  /**
   * Draw the annotation OUT OF FLOW, above the word, instead of letting ruby
   * layout widen the word to fit it.
   *
   * The right answer differs by script, and it turns on one question: is the
   * annotation about as wide as the word it sits above?
   *
   * Japanese kana is. としょかん is no wider than 図書館, so ruby layout has
   * nothing to do, and the rare case where it does widens 勉強 into 勉 強 while
   * its neighbours stay tight. Out of flow keeps every word its own width.
   *
   * Chinese pinyin is NOT. chángcháng is half again as wide as 常常, so out of
   * flow leaves the annotation nowhere to go and it collides with the word
   * beside it. Ruby layout widening the base is the correct typography there,
   * and the reason to leave this off.
   */
  annotationOverhang?: boolean;
}

/**
 * How the lookup reaches a dictionary key when the written form is not one
 * (#289). Korean is the pack that needs it, and it needs both halves.
 *
 * Korean writes its grammar as postpositions and endings that attach with no
 * space. 도서관에서 is one written token holding 도서관 plus the locative 에서, and
 * 좋아하지 holds the stem of 좋아하다 plus the connective 지.
 *
 * kaikki gives the Korean dump one half of that. It DOES enumerate finite
 * conjugation, so 먹었어요 resolves to 먹다 through the inflections table already.
 * That is the difference from Japanese, which needed a morphological analyser.
 * It enumerates no postposition and no connective ending.
 *
 * Measured against the 5,000-eojeol coverage corpus: the exact key and the
 * inflections table answer 50.3% of it. Clitics take it to 83.5%, and endings
 * to 91.4%.
 *
 * The lookup runs this LAST, after the exact key and after the inflections
 * table, so a word that is a headword in its own right keeps its own entry.
 * 보다 is both the verb "to see" and the comparative particle, and the verb
 * wins.
 */
export interface MorphologyConfig {
  /**
   * Postpositions to peel from the end. The stem is then looked up AS WRITTEN,
   * because a postposition attaches to a finished word.
   *
   * Order does not matter. The stripper sorts by length and takes the longest
   * match first, so 에게서 wins over 에.
   */
  clitics: string[];
  /**
   * How many postpositions may stack. Korean allows 도서관에서는, which is two.
   * Three is rare, and the extra pass only adds false matches.
   */
  maxClitics: number;
  /**
   * Verb and adjective endings to peel. The stem is then looked up with
   * `citation` appended, because a Korean stem is not a word on its own.
   *
   * These are the connective and auxiliary endings kaikki leaves out. A finite
   * ending does not belong here: 먹었어요 is a form row on 먹다 already, and
   * peeling it would only find the same entry by a longer road.
   */
  endings?: string[];
  /** Appended to a peeled stem to make the dictionary form. Korean: 다. */
  citation?: string;
  /**
   * Shortest stem either peel may leave. Korean sets 1, because a one-syllable
   * noun is a common word (집에 holds 집) and so is a one-syllable verb stem
   * (하지 holds the stem of 하다).
   */
  minStem: number;
  /**
   * Prefixes to peel from the start. The remainder is looked up AS WRITTEN.
   * Indonesian uses this for meN-/ber-/di-/ter- (membeli → beli). Italian
   * uses it for elision clitics (l'italiano → italiano).
   *
   * Order does not matter. The stripper sorts by length, so meng wins over me.
   */
  prefixes?: string[];
  /**
   * How many prefixes may stack. Defaults to 1, which is what id and it need:
   * a voice prefix and an elision clitic each appear once.
   *
   * Arabic needs more. It writes its conjunctions, prepositions and article as
   * proclitics with no space, and they stack in a fixed order: وبالقلم is و +
   * ب + ال + قلم, three peels deep. A one-pass peel answers و and stops at
   * بالقلم, which is not a key.
   */
  maxPrefixes?: number;
  /**
   * Shortest stem a prefix peel may leave. Defaults to `minStem`. Tagalog sets
   * 4, because a short stem is often a different word: pagiging is not igi.
   */
  minPrefixStem?: number;
  /**
   * Order candidates by how many peels they take, and at equal depth try the
   * prefix-only peel first. Hebrew needs both: שאני is ש + אני and not a
   * clitic peel to שא, and שולחנו is שולחן + ו and not ש + ו + לחנו.
   */
  prefixesFirst?: boolean;
  /**
   * Initial mutations: a substitution at the front of the word, not a peel.
   * Welsh, Irish and Scottish Gaelic change the first letter for grammar.
   * Scottish Gaelic turns `bean` into `bhean`. A prefix rule would strip `bh`
   * and leave `ean`, which is not the lemma.
   *
   * Each rule maps a surface start onto a lemma start. The remainder stays.
   * `bhean` plus `{ from: 'bh', to: 'b' }` gives `bean`.
   *
   * This runs after the exact key and after the forms table, in the same
   * place as the Korean peel. An exact headword still wins: `tha` is its
   * own word and must not become `ta`.
   *
   * Order does not matter. The stripper sorts by `from` length, so `t-s`
   * wins over `t-` if a pack lists both.
   *
   * `label` names the mutation in the "… form of" line of the drawer. Without
   * it the line shows `from`, and the reader sees "bh form of bean".
   */
  mutations?: Array<{ from: string; to: string; label?: string }>;
  /**
   * Suffix rewrites for regular inflection that changes the end of the stem
   * (#587). English uses them: `cities` gives `city`, `stopped` gives `stop`,
   * and `hoping` gives `hope`.
   *
   * Each rule removes `suffix` and appends `replace`, which defaults to
   * nothing. Two options cover the English spelling rules:
   *
   * - `undouble` also tries the stem with one copy of a doubled final
   *   consonant removed: `stopp` gives `stop`, `bigg` gives `big`.
   * - `silentE` restores a silent e. When the stem ends in consonant, vowel,
   *   consonant, the `e` form goes first: `hop` + `e` gives `hope` before
   *   `hop`, because English doubles that consonant for `hop` (`hopping`).
   *   `visit` + `e` is not a key, so `visiting` still finds `visit`.
   *
   * ORDER MATTERS. The rules run in the order listed, and the caller takes the
   * first candidate that is a key. Put the shortest suffix first: `uses` must
   * try `-s` (`use`) before `-es` (`us`), and `lies` must try `-s` (`lie`)
   * before `-ies` (`ly`).
   *
   * An exact key always wins first, so a rule cannot displace a headword.
   * `label` names the rule in the "… form of" line of the drawer.
   */
  suffixRules?: Array<{
    suffix: string;
    replace?: string;
    undouble?: boolean;
    silentE?: boolean;
    label?: string;
  }>;
}

export interface LanguageConfig {
  /** English name, e.g. "German". */
  name: string;
  /** Endonym, e.g. "Deutsch". */
  native: string;
  /** Short code; equals this entry's key in LANGUAGES (e.g. "de"). */
  code: LanguageCode;
  /** Flag emoji. */
  flag: string;
  /** Primary TTS locale, e.g. "de-DE". Required when 'google' ∈ pronunciation.audio. */
  ttsCode?: string;
  /** Preferred Google Cloud TTS voice. Required when 'google' ∈ pronunciation.audio. */
  ttsVoice?: string;
  /** Tatoeba 3-letter code, e.g. "deu". */
  tatoebaCode: string;
  /**
   * True when Lector can write meanings in this language for a learner of another one.
   * False for a classical or constructed language that has no native readers to gloss for.
   */
  canGloss: boolean;
  /** Browser-TTS fallback locales, most-specific first. Only meaningful for 'google' languages. */
  fallbackTts?: string[];
  /** Cloze stop-words — function words never worth blanking. */
  avoidWords: Set<string>;
  /** Sample sentence for voice/settings previews. */
  testPhrase: string;
  /** Which engines (if any) may speak this language + optional phonetic gloss (#307 §3.2). */
  pronunciation: PronunciationConfig;
  /** Script behavior — tokenization, folding, direction (#289). */
  script: ScriptConfig;
  /** How the lookup reaches a key when the written form is not one (ko). */
  morphology?: MorphologyConfig;
  /**
   * Who can select this pack (#585). Absent means 'live'.
   *
   * 'hidden' keeps a pack in the registry but out of the interface pickers.
   * Use it for a pack that is not ready for learners yet. The gate is for the
   * interface only: the API accepts a hidden pack like any other pack, and an
   * account that already uses one keeps working in it. A deployment can offer
   * a hidden pack in the pickers for testing: list its code in
   * LECTOR_PREVIEW_LANGUAGES. See `languages/availability.ts`.
   */
  availability?: LanguageAvailability;
}

/** Read `LanguageConfig.availability`. */
export type LanguageAvailability = 'live' | 'hidden';
