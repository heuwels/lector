import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LANGUAGES, type LanguageCode } from '@/lib/languages';
import {
  READER_FONTS,
  READER_FONT_IDS,
  fontSupportsLanguage,
  fontsForLanguage,
  isReaderFontId,
  readerFontStack,
} from './reader-fonts';

describe('reader fonts', () => {
  it('has a next/font loader for every font in the list', () => {
    const loaders = readFileSync(join(__dirname, '../app/reader-font-faces.ts'), 'utf8');
    const declared = [...loaders.matchAll(/variable: '(--font-reader-[a-z0-9-]+)'/g)].map(
      (match) => match[1],
    );
    const listed = READER_FONT_IDS.filter((id) => id !== 'literata').map(
      (id) => READER_FONTS[id].variable,
    );
    expect(declared.sort()).toEqual(listed.sort());
  });

  it('offers the default and at least two other fonts for every language', () => {
    for (const code of Object.keys(LANGUAGES) as LanguageCode[]) {
      expect(fontsForLanguage(code)[0], code).toBe('literata');
      expect(fontsForLanguage(code).length, code).toBeGreaterThanOrEqual(3);
    }
  });

  it('matches a font to the script of the language', () => {
    expect(fontSupportsLanguage('lexend', 'de')).toBe(true);
    expect(fontSupportsLanguage('lexend', 'ru')).toBe(false);
    expect(fontSupportsLanguage('source-serif-4', 'el')).toBe(true);
    expect(fontSupportsLanguage('source-serif-4', 'grc')).toBe(false);
    expect(fontSupportsLanguage('noto-sans-jp', 'ja')).toBe(true);
    expect(fontSupportsLanguage('noto-sans-jp', 'zh')).toBe(false);
    expect(fontsForLanguage('ar')).toEqual([
      'literata',
      'noto-naskh-arabic',
      'amiri',
      'noto-sans-arabic',
    ]);
  });

  it('keeps the Literata stack the reader always used', () => {
    expect(readerFontStack('literata')).toBe('var(--font-literata), Georgia, serif');
    expect(readerFontStack('lora')).toBe(
      'var(--font-reader-lora), var(--font-literata), Georgia, serif',
    );
    expect(readerFontStack('inter')).toBe('var(--font-reader-inter), system-ui, sans-serif');
  });

  it('accepts only the ids in the list', () => {
    expect(isReaderFontId('inter')).toBe(true);
    expect(isReaderFontId('Comic Sans')).toBe(false);
    expect(isReaderFontId('toString')).toBe(false);
    expect(isReaderFontId(4)).toBe(false);
  });
});
