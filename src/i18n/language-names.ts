import { LANGUAGES, type GlossLanguageCode } from '@/lib/languages';
import { DEFAULT_LOCALE, type Locale } from './config';
import { activeCatalogue } from './translator';

/**
 * The name of a language as the interface shows it inside a sentence. English
 * uses the name from the language registry. Each other interface language uses
 * the name that the browser has for it, and the registry name if it has none.
 */
export function languageName(
  code: GlossLanguageCode,
  locale: Locale = activeCatalogue().locale,
): string {
  if (locale === DEFAULT_LOCALE) return LANGUAGES[code].name;
  try {
    const name = new Intl.DisplayNames([locale], { type: 'language', fallback: 'none' }).of(code);
    if (name) return name;
  } catch {
    // An engine with no data for this locale or this code uses the registry name.
  }
  return LANGUAGES[code].name;
}
