'use client';

import { useEffect, useState } from 'react';
import { getFluencyStats, onFluencyStatsChange, type FluencyStats } from './data-layer';

export interface FluencyStatsState {
  stats: FluencyStats | null;
  /** True when the last read failed. Callers then show their own fallback. */
  failed: boolean;
}

// One bulk action can send many writes. Read the counts once after them.
const REFRESH_DELAY_MS = 150;

/**
 * The word counts of `language`, from the same cached query that the language
 * menu reads. The value refreshes after every word-state write.
 */
export function useFluencyStats(language: string): FluencyStatsState {
  const [state, setState] = useState<FluencyStatsState & { language: string | null }>({
    language: null,
    stats: null,
    failed: false,
  });

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      getFluencyStats(language).then(
        (stats) => {
          if (live) setState({ language, stats, failed: false });
        },
        () => {
          if (live) setState({ language, stats: null, failed: true });
        },
      );
    };
    load();
    const unsubscribe = onFluencyStatsChange(() => {
      clearTimeout(timer);
      timer = setTimeout(load, REFRESH_DELAY_MS);
    });
    return () => {
      live = false;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [language]);

  return state.language === language
    ? { stats: state.stats, failed: state.failed }
    : { stats: null, failed: false };
}
