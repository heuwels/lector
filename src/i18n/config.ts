export const LOCALES = ['en', 'es', 'lt'] as const;

export type Locale = (typeof LOCALES)[number];

/**
 * The locales with a catalogue that is not complete. A message that such a
 * locale does not hold shows in English. The browser language never selects a
 * partial locale: the user selects it in Settings.
 */
export const PARTIAL_LOCALES: readonly Locale[] = [];

/** The name of each locale in its own language, for the control in Settings. */
export const LOCALE_NAMES: Record<Locale, string> = {
  en: 'English',
  es: 'Español',
  lt: 'Lietuvių',
};

/** The direction of a run of text. */
export type TextDirection = 'ltr' | 'rtl';

/**
 * The direction of the interface text of each locale (#593). The provider sets
 * it on `<html dir>`. A right-to-left locale changes the direction of the
 * whole interface, and `TargetText` keeps the study text in its own direction.
 */
export const LOCALE_DIRECTIONS: Record<Locale, TextDirection> = {
  en: 'ltr',
  es: 'ltr',
  lt: 'ltr',
};

export function localeDirection(locale: Locale): TextDirection {
  return LOCALE_DIRECTIONS[locale];
}

export function isPartialLocale(locale: Locale): boolean {
  return PARTIAL_LOCALES.includes(locale);
}

export const DEFAULT_LOCALE: Locale = 'en';

/** localStorage key of the interface language that the user selected. */
export const LOCALE_STORAGE_KEY = 'lector-interface-language';

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}

function matchLocale(tag: string): Locale | null {
  const lower = tag.toLowerCase();
  if (isLocale(lower)) return lower;
  const base = lower.split('-')[0];
  return isLocale(base) ? base : null;
}

/**
 * Order: the stored selection, then the browser languages, then the default locale.
 * A browser language does not select a partial locale.
 */
export function resolveLocale(
  stored: string | null | undefined,
  browserLanguages: readonly string[] = [],
): Locale {
  if (isLocale(stored)) return stored;
  for (const tag of browserLanguages) {
    const match = matchLocale(tag);
    if (match && !isPartialLocale(match)) return match;
  }
  return DEFAULT_LOCALE;
}

/**
 * The tag for number and date formats: the first browser language that is a
 * regional form of `locale`, for example `en-GB` for `en`.
 */
export function regionalLocale(locale: Locale, browserLanguages: readonly string[] = []): string {
  for (const tag of browserLanguages) {
    if (matchLocale(tag) !== locale) continue;
    try {
      return Intl.getCanonicalLocales(tag)[0] ?? locale;
    } catch {
      return locale;
    }
  }
  return locale;
}
