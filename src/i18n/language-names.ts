import { LANGUAGES, type GlossLanguageCode } from '@/lib/languages';

/** The name of a language as the interface shows it inside a sentence. */
export function languageName(code: GlossLanguageCode): string {
  return LANGUAGES[code].name;
}
