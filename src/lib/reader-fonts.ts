// Each font here must have a next/font loader in src/app/reader-font-faces.ts.
// This file holds no next/font call, so tests and the API can import it.

import type { LanguageCode } from '@/lib/languages';

/** A writing system, at the level that decides which fonts can draw it. */
export type WritingSystem =
  | 'latin'
  | 'vietnamese'
  | 'cyrillic'
  | 'greek'
  | 'greek-polytonic'
  | 'arabic'
  | 'hebrew'
  | 'devanagari'
  | 'bengali'
  | 'japanese'
  | 'korean'
  | 'chinese-simplified';

/** A new language pack must add a line here. */
export const LANGUAGE_WRITING_SYSTEMS: Record<LanguageCode, WritingSystem> = {
  af: 'latin',
  ar: 'arabic',
  bn: 'bengali',
  cs: 'latin',
  de: 'latin',
  el: 'greek',
  en: 'latin',
  eo: 'latin',
  es: 'latin',
  fi: 'latin',
  fr: 'latin',
  gd: 'latin',
  grc: 'greek-polytonic',
  hbo: 'hebrew',
  he: 'hebrew',
  hi: 'devanagari',
  hu: 'latin',
  id: 'latin',
  it: 'latin',
  ja: 'japanese',
  ko: 'korean',
  la: 'latin',
  lt: 'latin',
  nb: 'latin',
  nl: 'latin',
  pl: 'latin',
  pt: 'latin',
  ru: 'cyrillic',
  sv: 'latin',
  tl: 'latin',
  tr: 'latin',
  uk: 'cyrillic',
  vi: 'vietnamese',
  zh: 'chinese-simplified',
};

export interface ReaderFont {
  /** The family name on Google Fonts. */
  family: string;
  /** Must match the `variable` of the loader in reader-font-faces.ts. */
  variable: string;
  generic: 'serif' | 'sans-serif';
  writingSystems: readonly WritingSystem[];
}

const EUROPEAN: readonly WritingSystem[] = [
  'latin',
  'vietnamese',
  'cyrillic',
  'greek',
  'greek-polytonic',
];

export const READER_FONTS = {
  literata: {
    family: 'Literata',
    variable: '--font-literata',
    generic: 'serif',
    writingSystems: EUROPEAN,
  },
  'noto-serif': {
    family: 'Noto Serif',
    variable: '--font-reader-noto-serif',
    generic: 'serif',
    writingSystems: EUROPEAN,
  },
  'source-serif-4': {
    family: 'Source Serif 4',
    variable: '--font-reader-source-serif-4',
    generic: 'serif',
    writingSystems: ['latin', 'vietnamese', 'cyrillic', 'greek'],
  },
  'eb-garamond': {
    family: 'EB Garamond',
    variable: '--font-reader-eb-garamond',
    generic: 'serif',
    writingSystems: EUROPEAN,
  },
  'gentium-book-plus': {
    family: 'Gentium Book Plus',
    variable: '--font-reader-gentium-book-plus',
    generic: 'serif',
    writingSystems: EUROPEAN,
  },
  merriweather: {
    family: 'Merriweather',
    variable: '--font-reader-merriweather',
    generic: 'serif',
    writingSystems: ['latin', 'vietnamese', 'cyrillic'],
  },
  lora: {
    family: 'Lora',
    variable: '--font-reader-lora',
    generic: 'serif',
    writingSystems: ['latin', 'vietnamese', 'cyrillic'],
  },
  'noto-sans': {
    family: 'Noto Sans',
    variable: '--font-reader-noto-sans',
    generic: 'sans-serif',
    writingSystems: [...EUROPEAN, 'devanagari'],
  },
  inter: {
    family: 'Inter',
    variable: '--font-reader-inter',
    generic: 'sans-serif',
    writingSystems: EUROPEAN,
  },
  'atkinson-hyperlegible-next': {
    family: 'Atkinson Hyperlegible Next',
    variable: '--font-reader-atkinson-hyperlegible-next',
    generic: 'sans-serif',
    writingSystems: ['latin'],
  },
  lexend: {
    family: 'Lexend',
    variable: '--font-reader-lexend',
    generic: 'sans-serif',
    writingSystems: ['latin', 'vietnamese'],
  },
  'noto-naskh-arabic': {
    family: 'Noto Naskh Arabic',
    variable: '--font-reader-noto-naskh-arabic',
    generic: 'serif',
    writingSystems: ['arabic'],
  },
  amiri: {
    family: 'Amiri',
    variable: '--font-reader-amiri',
    generic: 'serif',
    writingSystems: ['arabic'],
  },
  'noto-sans-arabic': {
    family: 'Noto Sans Arabic',
    variable: '--font-reader-noto-sans-arabic',
    generic: 'sans-serif',
    writingSystems: ['arabic'],
  },
  'noto-serif-hebrew': {
    family: 'Noto Serif Hebrew',
    variable: '--font-reader-noto-serif-hebrew',
    generic: 'serif',
    writingSystems: ['hebrew'],
  },
  'frank-ruhl-libre': {
    family: 'Frank Ruhl Libre',
    variable: '--font-reader-frank-ruhl-libre',
    generic: 'serif',
    writingSystems: ['hebrew'],
  },
  'noto-sans-hebrew': {
    family: 'Noto Sans Hebrew',
    variable: '--font-reader-noto-sans-hebrew',
    generic: 'sans-serif',
    writingSystems: ['hebrew'],
  },
  'noto-serif-devanagari': {
    family: 'Noto Serif Devanagari',
    variable: '--font-reader-noto-serif-devanagari',
    generic: 'serif',
    writingSystems: ['devanagari'],
  },
  'noto-serif-bengali': {
    family: 'Noto Serif Bengali',
    variable: '--font-reader-noto-serif-bengali',
    generic: 'serif',
    writingSystems: ['bengali'],
  },
  'noto-sans-bengali': {
    family: 'Noto Sans Bengali',
    variable: '--font-reader-noto-sans-bengali',
    generic: 'sans-serif',
    writingSystems: ['bengali'],
  },
  'noto-serif-jp': {
    family: 'Noto Serif JP',
    variable: '--font-reader-noto-serif-jp',
    generic: 'serif',
    writingSystems: ['japanese'],
  },
  'noto-sans-jp': {
    family: 'Noto Sans JP',
    variable: '--font-reader-noto-sans-jp',
    generic: 'sans-serif',
    writingSystems: ['japanese'],
  },
  'noto-serif-kr': {
    family: 'Noto Serif KR',
    variable: '--font-reader-noto-serif-kr',
    generic: 'serif',
    writingSystems: ['korean'],
  },
  'noto-sans-kr': {
    family: 'Noto Sans KR',
    variable: '--font-reader-noto-sans-kr',
    generic: 'sans-serif',
    writingSystems: ['korean'],
  },
  'noto-serif-sc': {
    family: 'Noto Serif SC',
    variable: '--font-reader-noto-serif-sc',
    generic: 'serif',
    writingSystems: ['chinese-simplified'],
  },
  'noto-sans-sc': {
    family: 'Noto Sans SC',
    variable: '--font-reader-noto-sans-sc',
    generic: 'sans-serif',
    writingSystems: ['chinese-simplified'],
  },
} as const satisfies Record<string, ReaderFont>;

export type ReaderFontId = keyof typeof READER_FONTS;

export const DEFAULT_READER_FONT: ReaderFontId = 'literata';

export const READER_FONT_IDS = Object.keys(READER_FONTS) as ReaderFontId[];

export function isReaderFontId(value: unknown): value is ReaderFontId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(READER_FONTS, value);
}

export function fontSupportsLanguage(id: ReaderFontId, code: LanguageCode): boolean {
  const system = LANGUAGE_WRITING_SYSTEMS[code];
  return (READER_FONTS[id].writingSystems as readonly WritingSystem[]).includes(system);
}

/** The default stack applies everywhere: the browser draws a missing script with a device font. */
export function fontAppliesToLanguage(id: ReaderFontId, code: LanguageCode): boolean {
  return id === DEFAULT_READER_FONT || fontSupportsLanguage(id, code);
}

/** The default first, then the fonts that draw every letter of the language. */
export function fontsForLanguage(code: LanguageCode): ReaderFontId[] {
  return READER_FONT_IDS.filter((id) => fontAppliesToLanguage(id, code));
}

export function readerFontStack(id: ReaderFontId): string {
  if (id === DEFAULT_READER_FONT) return 'var(--font-literata), Georgia, serif';
  const font: ReaderFont = READER_FONTS[id];
  return font.generic === 'serif'
    ? `var(${font.variable}), var(--font-literata), Georgia, serif`
    : `var(${font.variable}), system-ui, sans-serif`;
}
