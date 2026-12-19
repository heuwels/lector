'use client';

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { IntlProvider } from 'use-intl';
import { formats } from './formats';
import { useInterfaceLocale } from './locale-store';
import SignupLanguage from './SignupLanguage';
import { localeDirection } from './config';
import { DEFAULT_CATALOGUE, loadCatalogue } from './messages';
import { activeCatalogue, formatLocale, setActiveCatalogue, TIME_ZONE } from './translator';

const subscribeToNothing = () => () => {};

export default function I18nProvider({ children }: { children: ReactNode }) {
  const locale = useInterfaceLocale();
  const [catalogue, setCatalogue] = useState(DEFAULT_CATALOGUE);
  const tag = useSyncExternalStore(
    subscribeToNothing,
    () => formatLocale(catalogue),
    () => catalogue.locale,
  );

  useEffect(() => {
    if (locale === activeCatalogue().locale) return;
    let cancelled = false;
    loadCatalogue(locale).then((next) => {
      if (cancelled) return;
      setActiveCatalogue(next);
      setCatalogue(next);
      document.documentElement.lang = next.locale;
      document.documentElement.dir = localeDirection(next.locale);
      document.title = next.messages.metadata.title;
      document
        .querySelector('meta[name="description"]')
        ?.setAttribute('content', next.messages.metadata.description);
    });
    return () => {
      cancelled = true;
    };
  }, [locale]);

  return (
    <IntlProvider locale={tag} messages={catalogue.messages} formats={formats} timeZone={TIME_ZONE}>
      <SignupLanguage />
      {children}
    </IntlProvider>
  );
}
