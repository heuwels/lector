import { Label } from '@/components/ui/label';
import { useTranslations } from '@/i18n';
import {
  glossFallbackNotice,
  glossLanguageNative,
  type GlossLanguageState,
  type OfferedGlossLanguage,
} from '@/lib/gloss-language';
import { LANGUAGES, type GlossLanguageCode, type LanguageCode } from '@/lib/languages';

export interface GlossLanguageSettingsViewProps {
  state: GlossLanguageState;
  /** The study languages in picker order. */
  studyLanguages: readonly LanguageCode[];
  pending: boolean;
  onDefaultChange: (code: GlossLanguageCode) => void;
  onOverrideChange: (language: LanguageCode, code: GlossLanguageCode | null) => void;
}

const SELECT_CLASS =
  'rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:border-ring focus:ring-1 focus:ring-ring focus:outline-none disabled:opacity-50';

/** The id and the test id of the select for one study language. */
function overrideSelectId(code: LanguageCode): string {
  return `gloss-language-override-${code}`;
}

/** The offered languages, plus a stored value that is no longer offered, so the select shows it. */
function optionsWith(
  offered: readonly OfferedGlossLanguage[],
  current: GlossLanguageCode | null,
  notAvailable: (language: string) => string,
): Array<{ code: GlossLanguageCode; label: string }> {
  const options = offered.map((o) => ({ code: o.code, label: o.native }));
  if (current && !options.some((o) => o.code === current)) {
    options.push({ code: current, label: notAvailable(glossLanguageNative(current)) });
  }
  return options;
}

export function GlossLanguageSettingsView({
  state,
  studyLanguages,
  pending,
  onDefaultChange,
  onOverrideChange,
}: GlossLanguageSettingsViewProps) {
  const t = useTranslations('settings.glossLanguage');
  const notAvailable = (language: string) => t('notAvailableOption', { language });
  const byLanguage = new Map(state.languages.map((entry) => [entry.language, entry]));
  const defaultNative = glossLanguageNative(state.default);

  return (
    <div className="mt-6 border-t border-border pt-4" data-testid="gloss-language-settings">
      <h3 className="mb-1 text-sm font-semibold text-foreground">{t('heading')}</h3>
      <p className="mb-4 text-sm text-muted-foreground">{t('description')}</p>

      <div className="mb-4 flex flex-col gap-2">
        <Label htmlFor="gloss-language-default">{t('defaultLabel')}</Label>
        <select
          id="gloss-language-default"
          data-testid="gloss-language-default"
          value={state.default}
          disabled={pending}
          onChange={(event) => onDefaultChange(event.target.value as GlossLanguageCode)}
          className={SELECT_CLASS}
        >
          {optionsWith(state.offered, state.default, notAvailable).map((option) => (
            <option key={option.code} value={option.code}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      <ul className="divide-y divide-border">
        {studyLanguages.map((code) => {
          const entry = byLanguage.get(code);
          const override = entry?.override ?? null;
          const notice = entry ? glossFallbackNotice(entry) : null;
          const selectId = overrideSelectId(code);
          const choices = optionsWith(
            state.offered.filter((o) => o.code !== code),
            override,
            notAvailable,
          );
          return (
            <li key={code} data-testid={`gloss-language-${code}`} className="py-3">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-lg">{LANGUAGES[code].flag}</span>
                <span className="flex-1 text-sm text-foreground">{LANGUAGES[code].native}</span>
                <Label htmlFor={selectId} className="text-muted-foreground">
                  {t('overrideLabel')}
                </Label>
                <select
                  id={selectId}
                  data-testid={selectId}
                  value={override ?? ''}
                  disabled={pending}
                  onChange={(event) =>
                    onOverrideChange(code, (event.target.value || null) as GlossLanguageCode | null)
                  }
                  className={SELECT_CLASS}
                >
                  <option value="">{t('defaultOption', { language: defaultNative })}</option>
                  {choices.map((option) => (
                    <option key={option.code} value={option.code}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
              {notice && (
                <p
                  role="status"
                  data-testid={`gloss-language-notice-${code}`}
                  className="mt-2 rounded-md bg-amber-100 px-3 py-2 text-xs text-amber-950 dark:bg-amber-950 dark:text-amber-100"
                >
                  {notice}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
