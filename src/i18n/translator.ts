import {
  createFormatter,
  createTranslator,
  type NamespaceKeys,
  type NestedKeyOf,
} from 'use-intl/core';
import { regionalLocale } from './config';
import { formats } from './formats';
import { DEFAULT_CATALOGUE, type Catalogue, type Messages } from './messages';

export const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

let active: Catalogue = DEFAULT_CATALOGUE;

export function activeCatalogue(): Catalogue {
  return active;
}

/** Only `I18nProvider` calls this. */
export function setActiveCatalogue(next: Catalogue): void {
  active = next;
}

/** The locale tag for plural rules and for number and date formats. */
export function formatLocale(catalogue: Catalogue = active): string {
  if (typeof navigator === 'undefined') return catalogue.locale;
  return regionalLocale(catalogue.locale, navigator.languages);
}

/**
 * The translator for code outside React. Call it when the text is necessary,
 * never at module load, so that the text is in the current locale.
 */
export function getTranslator<
  const Namespace extends NamespaceKeys<Messages, NestedKeyOf<Messages>> = never,
>(namespace?: Namespace) {
  return createTranslator<Messages, Namespace>({
    locale: formatLocale(),
    messages: active.messages,
    namespace,
    formats,
    timeZone: TIME_ZONE,
  });
}

/** The number, date and list formatter for code outside React. */
export function getFormatter() {
  return createFormatter({ locale: formatLocale(), formats, timeZone: TIME_ZONE });
}
