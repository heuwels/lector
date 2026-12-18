'use client';

import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/i18n';
import { setSetting } from '@/lib/data-layer';
import {
  availableLanguages,
  LANGUAGES,
  normalizeEnabledLanguages,
  withLanguageDisabled,
  withLanguageEnabled,
} from '@/lib/languages';
import type { LanguageCode } from '@/types/language';
import { useActiveLanguage, useEnabledLanguages } from '@/utils/hooks';
import { notifyLanguageListChanged } from '@/utils/storage';
import GlossLanguageSettings from '../GlossLanguageSettings';

export default function LanguagesSettings() {
  const activeLang = useActiveLanguage();
  const enabledCodes = useEnabledLanguages();
  const [pending, setPending] = useState(false);
  const [adding, setAdding] = useState<LanguageCode | ''>('');
  const t = useTranslations('settings.languages');

  // A hidden pack (#585) that the account already uses stays listed. Only the
  // add choices leave it out.
  const listed = normalizeEnabledLanguages([...enabledCodes, activeLang.code]);
  const addable = availableLanguages(listed);

  async function save(next: LanguageCode[], message: string) {
    setPending(true);
    try {
      await setSetting('enabledLanguages', next);
      notifyLanguageListChanged();
      toast.success(message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('saveFailed'));
    } finally {
      setPending(false);
    }
  }

  async function add() {
    if (!adding) return;
    const code = adding;
    setAdding('');
    await save(withLanguageEnabled(listed, code), t('added', { language: LANGUAGES[code].native }));
  }

  async function remove(code: LanguageCode) {
    await save(
      withLanguageDisabled(listed, code),
      t('removed', { language: LANGUAGES[code].native }),
    );
  }

  return (
    <section className="panel p-6" data-testid="languages-settings">
      <h2 className="mb-1 text-lg font-semibold text-foreground">{t('heading')}</h2>
      <p className="mb-4 text-sm text-muted-foreground">{t('description')}</p>

      <ul className="mb-4 divide-y divide-border">
        {listed.map((code) => (
          <li
            key={code}
            data-testid={`enabled-language-${code}`}
            className="flex items-center gap-3 py-2"
          >
            <span className="text-lg">{LANGUAGES[code].flag}</span>
            <span className="flex-1 text-sm text-foreground">{LANGUAGES[code].native}</span>
            {code === activeLang.code ? (
              <span className="text-xs text-muted-foreground">{t('inUse')}</span>
            ) : (
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={pending}
                aria-label={t('remove', { language: LANGUAGES[code].native })}
                data-testid={`remove-language-${code}`}
                onClick={() => remove(code)}
              >
                <X />
              </Button>
            )}
          </li>
        ))}
      </ul>

      {addable.length > 0 && (
        <div className="flex gap-2">
          <select
            value={adding}
            data-testid="add-language-select"
            onChange={(event) => setAdding(event.target.value as LanguageCode | '')}
            className="flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:border-ring focus:ring-1 focus:ring-ring focus:outline-none"
          >
            <option value="">{t('addPlaceholder')}</option>
            {addable.map((code) => (
              <option key={code} value={code}>
                {LANGUAGES[code].native}
              </option>
            ))}
          </select>
          <Button disabled={pending || !adding} data-testid="add-language" onClick={add}>
            <Plus />
            {t('add')}
          </Button>
        </div>
      )}

      <GlossLanguageSettings studyLanguages={listed} />
    </section>
  );
}
