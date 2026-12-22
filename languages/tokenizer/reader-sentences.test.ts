import { describe, expect, it } from 'vitest';
import { tokenizeWords } from './index';
import { LANGUAGES, type LanguageCode } from '../registry';

// The lesson texts of the language specs that e2e/ held before. The reader
// draws one button for each word token, so each word below must be one token.
// A word in `absent` must not be a token, because the reader must not split
// the longer word that contains it.

interface ReaderCase {
  language: LanguageCode;
  text: string;
  words: string[];
  absent?: string[];
}

const CASES: ReaderCase[] = [
  {
    language: 'pl',
    text: 'Kupiłem nową książkę za pięćdziesiąt złotych. Żółw i gęś zjadły pączki w mieście.',
    words: ['Żółw', 'pięćdziesiąt', 'gęś', 'książkę'],
  },
  {
    language: 'cs',
    text: 'Koupil jsem novou knihu za padesát korun. Příliš žluťoučký kůň úpěl ďábelské ódy.',
    words: ['žluťoučký', 'kůň', 'ďábelské', 'knihu'],
  },
  {
    language: 'he',
    text: 'הילד קרא ספר בבית. הכלב של צה"ל ישן ליד השולחן.',
    words: ['צה"ל', 'ספר'],
  },
  {
    language: 'gd',
    text: "Tha a' bhean anns an taigh. Tha an cù mòr. Chunnaic mi dhuine.",
    words: ["a'", 'bhean', 'taigh'],
  },
  {
    language: 'el',
    text: 'Διαβάζω ένα καλό βιβλίο. Το σπίτι είναι μεγάλο.',
    words: ['βιβλίο', 'σπίτι'],
  },
  {
    language: 'eo',
    text: 'La ĝardeno estas bela. Ŝi aĉetis ĉokoladon kaj ĵurnalon hodiaŭ.',
    words: ['ĝardeno'],
  },
  {
    language: 'tl',
    text: "Ako'y kumakain ng pagkain sa Biñan. Ang ganda-ganda ng bata’t aso.",
    words: ["Ako'y", 'kumakain', 'Biñan', 'ganda-ganda', 'bata’t'],
    absent: ['y', 't'],
  },
  {
    language: 'vi',
    text: 'Đường phố Hà Nội rất đẹp. Tôi thích ăn phở vào buổi sáng.',
    words: ['Đường', 'Nội', 'đẹp', 'thích', 'phở', 'buổi'],
  },
  {
    language: 'nb',
    text: 'Jeg kjøpte en ny bok. Her er en rød bjørn ved sjøen.',
    words: ['bjørn', 'sjøen', 'bok'],
  },
  {
    language: 'fi',
    text: 'Ostin uuden kirjan. Tämä päivä on kaunis.',
    words: ['kirjan', 'päivä'],
  },
  {
    language: 'tr',
    text: 'Işık söndü ve oda karanlık oldu. Öğrenciler kitaplarını çantaya koydular.',
    words: ['söndü', 'Öğrenciler', 'Işık'],
  },
  {
    language: 'sv',
    text: 'Jag köpte en ny bok. Här är en röd björn vid sjön.',
    words: ['björn', 'sjön', 'bok'],
  },
  {
    language: 'uk',
    text: "Я з'їв п'ять яблук сьогодні. Ґудзик на її сорочці зник, і вона їсть їжу без нього.",
    words: ['Ґудзик', 'їжу', "п'ять"],
    absent: ['п', 'ять'],
  },
  {
    language: 'hu',
    text: 'Vettem egy új könyvet. A ház a kertben áll.',
    words: ['könyvet', 'ház'],
  },
  {
    language: 'id',
    text: 'Saya membeli buku-buku baru di toko buku.',
    words: ['buku-buku', 'membeli'],
  },
  {
    language: 'la',
    text: 'Gallia est omnis divisa in partes tres. Amāre est vīvere.',
    words: ['Gallia', 'Amāre', 'partes'],
  },
  {
    language: 'hi',
    text: 'मैं एक किताब पढ़ता हूँ। यह पानी ठंडा है।',
    words: ['किताब', 'पढ़ता', 'पानी'],
  },
  {
    language: 'hbo',
    text: 'בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ׃ וַיִּכְרְתוּ גַם־שְׁנֵיהֶם בְּרִית׃',
    words: ['גַם־שְׁנֵיהֶם', 'בְּרֵאשִׁית'],
  },
  {
    language: 'it',
    text: "C'è l'italiano qui. Un'amica beve l'acqua.",
    words: ["C'è", "l'italiano", "Un'amica"],
    absent: ['italiano', 'amica'],
  },
  {
    language: 'it',
    text: "C'è un'amica qui.",
    words: ["C'è"],
  },
];

describe('reader tokens of the language packs', () => {
  it.each(CASES)('$language keeps each word of "$text" whole', ({ language, text, words }) => {
    const tokens = tokenizeWords(text, LANGUAGES[language]).map((token) => token.text);
    for (const word of words) {
      expect(tokens, `${language} ${word}`).toContain(word);
    }
  });

  it.each(CASES.filter((entry) => entry.absent))(
    '$language does not split a word of "$text"',
    ({ language, text, absent }) => {
      const tokens = tokenizeWords(text, LANGUAGES[language]).map((token) => token.text);
      for (const fragment of absent ?? []) {
        expect(tokens, `${language} ${fragment}`).not.toContain(fragment);
      }
    },
  );

  // The language picker shows the native name of the pack. Each old spec
  // waited for this text after it selected the language.
  it.each([
    ['gd', 'Gàidhlig'],
    ['el', 'Ελληνικά'],
    ['eo', 'Esperanto'],
    ['nb', 'Norsk'],
    ['cs', 'Čeština'],
    ['fi', 'Suomi'],
    ['tr', 'Türkçe'],
    ['sv', 'Svenska'],
    ['uk', 'Українська'],
    ['hu', 'Magyar'],
    ['id', 'Bahasa Indonesia'],
    ['tl', 'Tagalog'],
    ['vi', 'Tiếng Việt'],
    ['la', 'Latina'],
    ['hi', 'हिन्दी'],
    ['hbo', 'עברית מקראית'],
    ['it', 'Italiano'],
  ] as const)('%s has the native name %s', (language, name) => {
    expect(LANGUAGES[language].native).toContain(name);
  });

  // The reader sets the text direction from the pack. The two Hebrew specs
  // asserted a right-to-left reader.
  it.each(['he', 'hbo'] as const)('%s is a right-to-left pack', (language) => {
    expect(LANGUAGES[language].script.direction).toBe('rtl');
  });
});
