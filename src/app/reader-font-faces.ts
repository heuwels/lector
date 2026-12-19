import {
  Noto_Serif,
  Source_Serif_4,
  EB_Garamond,
  Gentium_Book_Plus,
  Merriweather,
  Lora,
  Noto_Sans,
  Inter,
  Atkinson_Hyperlegible_Next,
  Lexend,
  Noto_Naskh_Arabic,
  Amiri,
  Noto_Sans_Arabic,
  Noto_Serif_Hebrew,
  Frank_Ruhl_Libre,
  Noto_Sans_Hebrew,
  Noto_Serif_Devanagari,
  Noto_Serif_Bengali,
  Noto_Sans_Bengali,
  Noto_Serif_JP,
  Noto_Sans_JP,
  Noto_Serif_KR,
  Noto_Sans_KR,
  Noto_Serif_SC,
  Noto_Sans_SC,
} from 'next/font/google';

// Mirrors READER_FONTS in src/lib/reader-fonts.ts. Not preloaded, so a browser
// downloads only the files of the font the reader shows.
const notoSerif = Noto_Serif({
  variable: '--font-reader-noto-serif',
  preload: false,
  display: 'swap',
});
const sourceSerif4 = Source_Serif_4({
  variable: '--font-reader-source-serif-4',
  preload: false,
  display: 'swap',
});
const ebGaramond = EB_Garamond({
  variable: '--font-reader-eb-garamond',
  preload: false,
  display: 'swap',
});
const gentiumBookPlus = Gentium_Book_Plus({
  variable: '--font-reader-gentium-book-plus',
  preload: false,
  display: 'swap',
  weight: ['400', '700'],
});
const merriweather = Merriweather({
  variable: '--font-reader-merriweather',
  preload: false,
  display: 'swap',
});
const lora = Lora({ variable: '--font-reader-lora', preload: false, display: 'swap' });
const notoSans = Noto_Sans({
  variable: '--font-reader-noto-sans',
  preload: false,
  display: 'swap',
});
const inter = Inter({ variable: '--font-reader-inter', preload: false, display: 'swap' });
const atkinsonHyperlegibleNext = Atkinson_Hyperlegible_Next({
  variable: '--font-reader-atkinson-hyperlegible-next',
  preload: false,
  display: 'swap',
  // next/font has no fallback metrics for this family.
  adjustFontFallback: false,
});
const lexend = Lexend({ variable: '--font-reader-lexend', preload: false, display: 'swap' });
const notoNaskhArabic = Noto_Naskh_Arabic({
  variable: '--font-reader-noto-naskh-arabic',
  preload: false,
  display: 'swap',
});
const amiri = Amiri({
  variable: '--font-reader-amiri',
  preload: false,
  display: 'swap',
  weight: ['400', '700'],
});
const notoSansArabic = Noto_Sans_Arabic({
  variable: '--font-reader-noto-sans-arabic',
  preload: false,
  display: 'swap',
});
const notoSerifHebrew = Noto_Serif_Hebrew({
  variable: '--font-reader-noto-serif-hebrew',
  preload: false,
  display: 'swap',
});
const frankRuhlLibre = Frank_Ruhl_Libre({
  variable: '--font-reader-frank-ruhl-libre',
  preload: false,
  display: 'swap',
});
const notoSansHebrew = Noto_Sans_Hebrew({
  variable: '--font-reader-noto-sans-hebrew',
  preload: false,
  display: 'swap',
});
const notoSerifDevanagari = Noto_Serif_Devanagari({
  variable: '--font-reader-noto-serif-devanagari',
  preload: false,
  display: 'swap',
});
const notoSerifBengali = Noto_Serif_Bengali({
  variable: '--font-reader-noto-serif-bengali',
  preload: false,
  display: 'swap',
});
const notoSansBengali = Noto_Sans_Bengali({
  variable: '--font-reader-noto-sans-bengali',
  preload: false,
  display: 'swap',
});
const notoSerifJp = Noto_Serif_JP({
  variable: '--font-reader-noto-serif-jp',
  preload: false,
  display: 'swap',
});
const notoSansJp = Noto_Sans_JP({
  variable: '--font-reader-noto-sans-jp',
  preload: false,
  display: 'swap',
});
const notoSerifKr = Noto_Serif_KR({
  variable: '--font-reader-noto-serif-kr',
  preload: false,
  display: 'swap',
});
const notoSansKr = Noto_Sans_KR({
  variable: '--font-reader-noto-sans-kr',
  preload: false,
  display: 'swap',
});
const notoSerifSc = Noto_Serif_SC({
  variable: '--font-reader-noto-serif-sc',
  preload: false,
  display: 'swap',
});
const notoSansSc = Noto_Sans_SC({
  variable: '--font-reader-noto-sans-sc',
  preload: false,
  display: 'swap',
});

/** Class names that define every reader font variable. Put them on <body>. */
export const readerFontVariables = [
  notoSerif.variable,
  sourceSerif4.variable,
  ebGaramond.variable,
  gentiumBookPlus.variable,
  merriweather.variable,
  lora.variable,
  notoSans.variable,
  inter.variable,
  atkinsonHyperlegibleNext.variable,
  lexend.variable,
  notoNaskhArabic.variable,
  amiri.variable,
  notoSansArabic.variable,
  notoSerifHebrew.variable,
  frankRuhlLibre.variable,
  notoSansHebrew.variable,
  notoSerifDevanagari.variable,
  notoSerifBengali.variable,
  notoSansBengali.variable,
  notoSerifJp.variable,
  notoSansJp.variable,
  notoSerifKr.variable,
  notoSansKr.variable,
  notoSerifSc.variable,
  notoSansSc.variable,
].join(' ');
