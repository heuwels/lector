import { DEFAULT_LOCALE, type Locale } from '../config';
import en from './en';

export type Messages = typeof en;

export interface Catalogue {
  locale: Locale;
  messages: Messages;
}

export const DEFAULT_CATALOGUE: Catalogue = { locale: DEFAULT_LOCALE, messages: en };

/** English is in the main bundle. Add each other locale as a dynamic `import()`. */
const loaders: Record<Locale, () => Promise<Messages>> = {
  en: async () => en,
};

export async function loadCatalogue(locale: Locale): Promise<Catalogue> {
  return { locale, messages: await loaders[locale]() };
}
