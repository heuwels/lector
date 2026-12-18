'use client';

import {
  LOCALES,
  LOCALE_NAMES,
  isLocale,
  isPartialLocale,
  setLocale,
  useInterfaceLocale,
  useTranslations,
} from '@/i18n';

/** The control for the language of the interface. It is a row of the Appearance block. */
export default function InterfaceLanguageSettings() {
  const locale = useInterfaceLocale();
  const t = useTranslations('settings.interfaceLanguage');

  return (
    <div className="mt-6">
      <label
        htmlFor="interface-language"
        className="mb-1 block text-sm font-medium text-foreground"
      >
        {t('label')}
      </label>
      <p className="mb-2 text-xs text-muted-foreground">{t('hint')}</p>
      <select
        id="interface-language"
        data-testid="interface-language"
        value={locale}
        onChange={(event) => {
          if (isLocale(event.target.value)) setLocale(event.target.value);
        }}
        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:border-ring focus:ring-1 focus:ring-ring focus:outline-none"
      >
        {LOCALES.map((code) => (
          <option key={code} value={code} lang={code}>
            {LOCALE_NAMES[code]}
          </option>
        ))}
      </select>
      {isPartialLocale(locale) && (
        <p data-testid="interface-language-partial" className="mt-2 text-xs text-muted-foreground">
          {t('partialNotice')}
        </p>
      )}
    </div>
  );
}
