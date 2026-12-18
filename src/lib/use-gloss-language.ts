'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from './api-base';
import type { GlossLanguageState } from './gloss-language';
import {
  DEFAULT_GLOSS_LANGUAGE,
  isGlossLanguageCode,
  type GlossLanguageCode,
  type LanguageCode,
} from './languages';

/** The gloss language that the API uses for a study language. English until the answer arrives. */
export function useEffectiveGlossLanguage(studyLanguage: LanguageCode): GlossLanguageCode {
  const [answer, setAnswer] = useState<{ study: LanguageCode; gloss: GlossLanguageCode } | null>(
    null,
  );

  useEffect(() => {
    let cancelled = false;
    apiFetch('/api/settings/gloss-languages')
      .then(async (res) => {
        if (!res.ok) return;
        const state: GlossLanguageState | null = await res.json();
        const gloss = state?.languages?.find(
          (entry) => entry.language === studyLanguage,
        )?.effective;
        if (isGlossLanguageCode(gloss) && !cancelled) setAnswer({ study: studyLanguage, gloss });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [studyLanguage]);

  return answer?.study === studyLanguage ? answer.gloss : DEFAULT_GLOSS_LANGUAGE;
}
