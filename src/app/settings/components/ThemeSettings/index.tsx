import { useTranslations } from '@/i18n';
import { type Theme } from '@/types/theme';
import { useTheme } from '@/utils/hooks';
import InterfaceLanguageSettings from '../InterfaceLanguageSettings';

const THEMES: Theme[] = ['light', 'dark', 'system'];

export default function ThemeSettings() {
  const { theme, setTheme } = useTheme();
  const t = useTranslations('settings.theme');

  const handleThemeChanged = (theme: Theme) => {
    setTheme(theme);
  };

  return (
    <section className="panel p-6">
      <h2 className="mb-4 text-lg font-semibold text-foreground">{t('heading')}</h2>
      <div>
        <label className="mb-2 block text-sm font-medium text-foreground">{t('label')}</label>
        <div className="flex gap-2">
          {THEMES.map((themeOpt) => (
            <button
              key={themeOpt}
              data-theme={themeOpt}
              onClick={() => handleThemeChanged(themeOpt)}
              className={`flex-1 rounded-md border px-4 py-2 text-sm font-medium capitalize transition-colors ${
                theme === themeOpt
                  ? 'border-primary bg-[var(--primary-soft)] text-primary'
                  : 'border-border bg-card text-foreground hover:bg-accent'
              }`}
            >
              {t(`options.${themeOpt}`)}
            </button>
          ))}
        </div>
      </div>
      <InterfaceLanguageSettings />
    </section>
  );
}
