'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from '@/i18n';
import { getTranslator } from '@/i18n/translator';
import { apiFetch } from '@/lib/api-base';
import { setSetting } from '@/lib/data-layer';
import { invalidateLookupCache } from '@/lib/dictionary-client';
import {
  GLOSS_LANGUAGE_KEY,
  GLOSS_LANGUAGE_OVERRIDES_KEY,
  glossLanguageNative,
  withGlossOverride,
  type GlossLanguageOverrides,
  type GlossLanguageState,
} from '@/lib/gloss-language';
import { LANGUAGES, type GlossLanguageCode, type LanguageCode } from '@/lib/languages';
import { GlossLanguageSettingsView } from './view';

async function fetchGlossLanguageState(): Promise<GlossLanguageState> {
  const res = await apiFetch('/api/settings/gloss-languages');
  if (!res.ok) throw new Error(getTranslator('settings.glossLanguage')('loadFailed'));
  return res.json();
}

/** Renders nothing until the gloss language state loads. */
export default function GlossLanguageSettings({
  studyLanguages,
}: {
  studyLanguages: readonly LanguageCode[];
}) {
  const t = useTranslations('settings.glossLanguage');
  const [state, setState] = useState<GlossLanguageState | null>(null);
  const [pending, setPending] = useState(false);
  const studyKey = studyLanguages.join(',');

  const reload = useCallback(async () => {
    try {
      setState(await fetchGlossLanguageState());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('loadFailed'));
    }
  }, [t]);

  useEffect(() => {
    let cancelled = false;
    fetchGlossLanguageState()
      .then((next) => {
        if (!cancelled) setState(next);
      })
      .catch(() => {
        if (!cancelled) setState(null);
      });
    return () => {
      cancelled = true;
    };
  }, [studyKey]);

  if (!state) return null;

  // A meaning looked up before the change is in the old gloss language.
  async function save(
    key: string,
    value: GlossLanguageCode | GlossLanguageOverrides,
    message: string,
  ) {
    setPending(true);
    try {
      await setSetting(key, value);
      invalidateLookupCache();
      await reload();
      toast.success(message);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('saveFailed'));
    } finally {
      setPending(false);
    }
  }

  return (
    <GlossLanguageSettingsView
      state={state}
      studyLanguages={studyLanguages}
      pending={pending}
      onDefaultChange={(code) =>
        save(GLOSS_LANGUAGE_KEY, code, t('defaultSaved', { language: glossLanguageNative(code) }))
      }
      onOverrideChange={(language, code) =>
        save(
          GLOSS_LANGUAGE_OVERRIDES_KEY,
          withGlossOverride(state.overrides, language, code),
          code
            ? t('overrideSaved', {
                studyLanguage: LANGUAGES[language].native,
                language: glossLanguageNative(code),
              })
            : t('overrideCleared', { studyLanguage: LANGUAGES[language].native }),
        )
      }
    />
  );
}
