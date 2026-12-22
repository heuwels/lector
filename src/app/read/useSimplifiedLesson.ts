import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { SETTINGS_KEYS } from '@/app/settings/constants';
import { getSimplifiedLesson, simplifyLesson } from '@/lib/data-layer';
import { hasSimplifiedText, isSimplifying, mergeSimplified } from '@/lib/simplified-lesson';
import type { SimplifiedLesson } from '@/types';

const POLL_MS = 2000;

export type ReaderVersion = 'original' | 'simplified';

function savedVersion(): ReaderVersion {
  return localStorage.getItem(SETTINGS_KEYS.READER_VERSION) === 'simplified'
    ? 'simplified'
    : 'original';
}

/** The simplified version of a lesson, its progress, and the version that the learner reads. */
export function useSimplifiedLesson(lessonId: string) {
  const [state, setState] = useState<{ lessonId: string; data: SimplifiedLesson | null } | null>(
    null,
  );
  const [version, setVersion] = useState<ReaderVersion>('original');
  const requestId = useRef(0);
  const data = state?.lessonId === lessonId ? state.data : null;

  const choose = useCallback((next: ReaderVersion) => {
    localStorage.setItem(SETTINGS_KEYS.READER_VERSION, next);
    setVersion(next);
  }, []);

  const load = useCallback(() => {
    const id = ++requestId.current;
    return getSimplifiedLesson(lessonId)
      .catch(() => null)
      .then((next) => {
        if (id !== requestId.current) return null;
        setState((previous) => ({
          lessonId,
          data: mergeSimplified(previous?.lessonId === lessonId ? previous.data : null, next),
        }));
        setVersion(savedVersion());
        return next;
      });
  }, [lessonId]);

  useEffect(() => {
    void load();
    return () => {
      requestId.current += 1;
    };
  }, [load]);

  const simplifying = isSimplifying(data);
  useEffect(() => {
    if (!simplifying) return;
    let live = true;
    const timer = setInterval(async () => {
      const next = await load();
      if (live && hasSimplifiedText(next)) choose('simplified');
    }, POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [simplifying, load, choose]);

  const simplify = useCallback(
    async (position: number) => {
      try {
        const next = await simplifyLesson(lessonId, position);
        requestId.current += 1;
        setState((previous) => ({
          lessonId,
          data: mergeSimplified(previous?.lessonId === lessonId ? previous.data : null, next),
        }));
      } catch (error) {
        // apiFetch already shows the plan-limit upsell for a 429.
        if ((error as { status?: unknown }).status !== 429) {
          toast.error(error instanceof Error ? error.message : String(error));
        }
      }
    },
    [lessonId],
  );

  return {
    /** False until the first answer, so that the reader restores its scroll position once. */
    isReady: state?.lessonId === lessonId,
    data,
    version: hasSimplifiedText(data) ? version : ('original' as const),
    choose,
    simplify,
    reload: load,
  };
}
