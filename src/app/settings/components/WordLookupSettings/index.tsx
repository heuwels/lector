'use client';

import { Button } from '@/components/ui/button';
import { useTranslations } from '@/i18n';
import type { WordPanelStyle } from '@/lib/word-panel-style';
import { useWordPanelStyle } from '@/utils/hooks';
import { writeWordPanelStyle } from '@/utils/storage';

const OPTIONS: {
  value: WordPanelStyle;
  labelKey: 'popup' | 'drawer';
  hintKey: 'popupHint' | 'drawerHint';
}[] = [
  { value: 'popup', labelKey: 'popup', hintKey: 'popupHint' },
  { value: 'drawer', labelKey: 'drawer', hintKey: 'drawerHint' },
];

export default function WordLookupSettings() {
  const t = useTranslations('settings.wordLookup');
  const style = useWordPanelStyle();
  const selected = OPTIONS.find((option) => option.value === style) ?? OPTIONS[0];

  return (
    <section className="panel p-6" data-testid="word-lookup-settings">
      <h2 className="mb-1 text-lg font-semibold text-foreground">{t('heading')}</h2>
      <p className="mb-4 text-sm text-muted-foreground">{t('description')}</p>
      <div className="flex gap-2" role="group" aria-label={t('heading')}>
        {OPTIONS.map((option) => (
          <Button
            key={option.value}
            variant={style === option.value ? 'default' : 'secondary'}
            aria-pressed={style === option.value}
            data-testid={`word-panel-style-${option.value}`}
            onClick={() => writeWordPanelStyle(option.value)}
          >
            {t(option.labelKey)}
          </Button>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground" data-testid="word-panel-style-hint">
        {t(selected.hintKey)} {t('deviceOnly')}
      </p>
    </section>
  );
}
