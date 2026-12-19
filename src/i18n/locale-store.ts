'use client';

import { useSyncExternalStore } from 'react';
import {
  DEFAULT_LOCALE,
  LOCALE_STORAGE_KEY,
  localeDirection,
  resolveLocale,
  type Locale,
  type TextDirection,
} from './config';

const LOCALE_CHANGED_EVENT = 'lector-interface-language-changed';

function readStoredLocale(): string | null {
  try {
    return localStorage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** The interface language of this browser. Call it on the client only. */
export function readLocale(): Locale {
  return resolveLocale(readStoredLocale(), navigator.languages);
}

/** Saves the interface language on this device and updates the provider. */
export function setLocale(locale: Locale): void {
  localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  window.dispatchEvent(new Event(LOCALE_CHANGED_EVENT));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(LOCALE_CHANGED_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(LOCALE_CHANGED_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** The prerendered HTML is in the default locale, so the server snapshot is that locale. */
/** The direction of the interface text in the selected locale (#593). */
export function useInterfaceDirection(): TextDirection {
  return localeDirection(useInterfaceLocale());
}

export function useInterfaceLocale(): Locale {
  return useSyncExternalStore(subscribe, readLocale, () => DEFAULT_LOCALE);
}
