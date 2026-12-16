'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-base';
import { setSetting } from '@/lib/data-layer';
import { invalidateLookupCache } from '@/lib/dictionary-client';
import {
  GLOSS_LANGUAGE_KEY,
  GLOSS_LANGUAGE_OVERRIDES_KEY,
  glossLanguageNative,
  previewGlossLanguagesFromEnv,
  withGlossOverride,
  type GlossLanguageOverrides,
  type GlossLanguageState,
} from '@/lib/gloss-language';
import { LANGUAGES, type GlossLanguageCode, type LanguageCode } from '@/lib/languages';
import { usePreviewGlossLanguagesEnv } from '@/lib/use-env';
import { GlossLanguageSettingsView } from './view';

async function fetchGlossLanguageState(): Promise<GlossLanguageState> {
  const res = await apiFetch('/api/settings/gloss-languages');
  if (!res.ok) throw new Error('Lector cannot load the languages for meanings');
  return res.json();
}

/** Renders nothing unless the deployment offers a gloss language beside English. */
export default function GlossLanguageSettings({
  studyLanguages,
}: {
  studyLanguages: readonly LanguageCode[];
}) {
  const previewEnv = usePreviewGlossLanguagesEnv();
  const offersMore =
    previewGlossLanguagesFromEnv({ PREVIEW_GLOSS_LANGUAGES: previewEnv }).length > 0;
  const [state, setState] = useState<GlossLanguageState | null>(null);
  const [pending, setPending] = useState(false);
  const studyKey = studyLanguages.join(',');

  const reload = useCallback(async () => {
    try {
      setState(await fetchGlossLanguageState());
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Lector cannot load the languages for meanings',
      );
    }
  }, []);

  useEffect(() => {
    if (!offersMore) return;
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
  }, [offersMore, studyKey]);

  if (!offersMore || !state) return null;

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
      toast.error(
        error instanceof Error ? error.message : 'Lector cannot save the language for meanings',
      );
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
        save(GLOSS_LANGUAGE_KEY, code, `Default meanings in ${glossLanguageNative(code)}`)
      }
      onOverrideChange={(language, code) =>
        save(
          GLOSS_LANGUAGE_OVERRIDES_KEY,
          withGlossOverride(state.overrides, language, code),
          code
            ? `${LANGUAGES[language].native}: meanings in ${glossLanguageNative(code)}`
            : `${LANGUAGES[language].native}: meanings in the default language`,
        )
      }
    />
  );
}
