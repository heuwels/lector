import type { Database } from 'bun:sqlite';
import { db } from '../db';
import { isValidLanguageCode, LANGUAGES, type LanguageCode } from './languages';

export const DEFAULT_GLOSS_LANGUAGE = 'en' as const;

export type GlossLanguageCode = typeof DEFAULT_GLOSS_LANGUAGE | LanguageCode;

export interface GlossLanguageInfo {
  readonly code: GlossLanguageCode;
  readonly name: string;
  readonly tatoebaCode: string;
}

const ENGLISH_GLOSS_INFO: GlossLanguageInfo = {
  code: 'en',
  name: 'English',
  tatoebaCode: 'eng',
};

interface SettingRow {
  value: string;
}

export function isValidGlossLanguageCode(code: string): code is GlossLanguageCode {
  return code === DEFAULT_GLOSS_LANGUAGE || isValidLanguageCode(code);
}

export function getGlossLanguageInfo(code: GlossLanguageCode): GlossLanguageInfo {
  if (code === DEFAULT_GLOSS_LANGUAGE) return ENGLISH_GLOSS_INFO;
  const pack = LANGUAGES[code];
  return { code, name: pack.name, tatoebaCode: pack.tatoebaCode };
}

export function glossLanguageArticle(langName: string): 'a' | 'an' {
  return /^[aeiou]/i.test(langName) ? 'an' : 'a';
}

export function getActiveGlossLanguageCode(
  userId: string,
  database: Database = db,
): GlossLanguageCode {
  const row = database
    .prepare('SELECT value FROM settings WHERE userId = ? AND key = ?')
    .get(userId, 'glossLanguage') as SettingRow | undefined;
  if (!row) return DEFAULT_GLOSS_LANGUAGE;

  const raw = row.value.replace(/^"|"$/g, '');
  if (isValidGlossLanguageCode(raw)) return raw;

  return DEFAULT_GLOSS_LANGUAGE;
}

export function getActiveGlossLanguageInfo(
  userId: string,
  database: Database = db,
): GlossLanguageInfo {
  return getGlossLanguageInfo(getActiveGlossLanguageCode(userId, database));
}

export function resolveGlossLanguage(
  requestGlossLang: string | null | undefined,
  userId: string,
  database: Database = db,
): GlossLanguageCode {
  if (requestGlossLang && isValidGlossLanguageCode(requestGlossLang)) return requestGlossLang;
  return getActiveGlossLanguageCode(userId, database);
}
