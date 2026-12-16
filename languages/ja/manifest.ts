// Japanese (#214). Segmented and read by a morphological analyser, not by
// Intl.Segmenter. See api/src/lib/ja-morphology.ts.
//
// ICU knows noun boundaries and does not model verb morphology, so it severed a
// kanji stem from its okurigana: 読んでいました became 読 | んで | いま | した.
// Neither half is a word, so no lookup matched and no reading was drawn.

// Japanese marks grammar with particles and auxiliaries rather than inflection,
// so those carry the sentence structure. Blanking one in a cloze asks the
// learner to guess syntax rather than vocabulary, and they stay out of the
// answer slot.
const AVOID_WORDS = new Set([
  // case particles
  'が',
  'を',
  'に',
  'で',
  'と',
  'へ',
  'から',
  'まで',
  'より',
  'の',
  // topic, focus and sentence-final particles
  'は',
  'も',
  'こそ',
  'しか',
  'だけ',
  'ばかり',
  'か',
  'ね',
  'よ',
  'な',
  'ぞ',
  'わ',
  'さ',
  // copula and its forms
  'だ',
  'です',
  'である',
  'でした',
  'じゃ',
  // the high-frequency verbs that carry grammar rather than meaning
  'ある',
  'いる',
  'する',
  'なる',
  'できる',
  'いう',
  'くる',
  'いく',
  // auxiliary and aspect endings that the segmenter leaves as separate tokens
  'ます',
  'ました',
  'ません',
  'ている',
  'てい',
  'した',
  'して',
  'ない',
  'なく',
  'たい',
  'れる',
  'られる',
  'せる',
  // demonstratives
  'これ',
  'それ',
  'あれ',
  'この',
  'その',
  'あの',
  'ここ',
  'そこ',
  'あそこ',
  'こう',
  'そう',
  'ああ',
  // interrogatives
  '何',
  'なに',
  'なん',
  '誰',
  'どこ',
  'いつ',
  'どう',
  'なぜ',
  'どの',
  'どれ',
  'いくつ',
  'いくら',
  // pronouns
  '私',
  'わたし',
  '僕',
  '俺',
  'あなた',
  '彼',
  '彼女',
  '自分',
  // conjunctions and connectives
  'そして',
  'しかし',
  'でも',
  'だから',
  'ので',
  'のに',
  'けど',
  'または',
  'たち',
]);

export const ja = {
  name: 'Japanese',
  native: '日本語',
  code: 'ja' as const,
  flag: '\u{1F1EF}\u{1F1F5}',
  ttsCode: 'ja-JP',
  // The lowest-lettered Standard voice, and female, matching the tier and
  // gender af/de/es/pt/ru/pl/zh use.
  ttsVoice: 'ja-JP-Standard-A',
  tatoebaCode: 'jpn',
  canGloss: true,
  fallbackTts: ['ja-JP', 'ja'],
  avoidWords: AVOID_WORDS,
  testPhrase: 'こんにちは。日本語を勉強しています。',
  // Furigana above each word (#289 4.4). Kanji hide their reading, which is the
  // same reason Chinese opts in and Esperanto does not.
  //
  // The reading comes from the morphological analyser, not the dictionary,
  // because a Japanese reading follows the sentence. 本 is ほん in 本を読む and
  // もと in 本を正す, and a dictionary holds one reading per headword. It also has
  // no headword for 読ん at all. See annotation.
  pronunciation: {
    audio: ['google'] as const,
    annotation: 'analyser' as const,
    // Han only. A kana word already shows its reading, and several single kana
    // are archaic kanji-words in the dictionary, so a lookup returns something
    // unrelated. See the note on annotationRequires.
    annotationRequires: '[\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF]',
    // Kana is no wider than the kanji beneath it, so the annotation sits above
    // the word instead of widening it. Pinyin is wider, which is why zh leaves
    // this off. See annotationOverhang.
    annotationOverhang: true,
  },
  script: {
    // Plain 'ja', not 'ja-JP'. The tag is handed to Intl.Segmenter and to the
    // lang attribute, and neither needs the region. Han unification makes the
    // language subtag load-bearing for glyph choice: the same codepoint renders
    // differently under ja and zh-Hans.
    bcp47: 'ja',
    direction: 'ltr' as const,
    // Japanese writes no spaces, so it takes the same segmenter path Chinese
    // does (#289 Phase 4).
    kind: 'cjk-unspaced' as const,
    // Kana and kanji have no letter case, so foldWord skips lowercasing.
    hasCase: false,
    // Fullwidth terminators. Japanese writes no space after 。 so the unspaced
    // sentence splitter scans instead of requiring one.
    sentenceTerminators: '。．！？!?',
    // Tighter than the Latin default of 1.9, which #570 reports as too airy for
    // Japanese. Two reasons the same number does not fit both scripts:
    //
    // - A Latin line needs room for an ascender over a descender, so 'g' under
    //   'l' does not touch. Kana and kanji sit inside the em box and cannot
    //   collide, so that room is empty space.
    // - Japanese writes no spaces, so the eye follows the line rather than the
    //   word gaps, and a wide gutter between the lines breaks that.
    //
    // 1.7 is a judgement call by eye, not a measurement. 1.6 read as cramped.
    //
    // This is the leading of PLAIN Japanese. It does not carry to a paragraph
    // with furigana on, which the annotation floor holds at a much wider value.
    // See MIN_ANNOTATED_LEADING: an out-of-flow reading has to fit between the
    // lines, and no setting can compress it away.
    prose: { lineHeight: 1.7 },
  },
};
