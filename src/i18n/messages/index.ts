import { DEFAULT_LOCALE, type Locale } from '../config';
import en from './en';

export type Messages = typeof en;

export interface Catalogue {
  locale: Locale;
  messages: Messages;
}

export const DEFAULT_CATALOGUE: Catalogue = { locale: DEFAULT_LOCALE, messages: en };

type MessageTree = { [key: string]: string | MessageTree };

/** Each message of `base`, replaced by the message of `overlay` where `overlay` has one. */
export function mergeMessages<T extends MessageTree>(base: T, overlay: MessageTree): T {
  const merged: MessageTree = { ...base };
  for (const [key, value] of Object.entries(overlay)) {
    const original = base[key];
    if (typeof value === 'string') {
      if (typeof original === 'string') merged[key] = value;
    } else if (original && typeof original !== 'string') {
      merged[key] = mergeMessages(original, value);
    }
  }
  return merged as T;
}

/**
 * English is in the main bundle. Add each other locale as a dynamic `import()`.
 * A locale can be partial: English fills each message that it does not hold.
 */
const loaders: Record<Locale, () => Promise<Messages>> = {
  en: async () => en,
  es: async () => mergeMessages(en, (await import('./es')).default),
  lt: async () => mergeMessages(en, (await import('./lt')).default),
};

export async function loadCatalogue(locale: Locale): Promise<Catalogue> {
  return { locale, messages: await loaders[locale]() };
}
