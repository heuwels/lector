'use client';

import { useTranslations } from '@/i18n';
import type { TextComplexity, WordCoverage } from '@/types';

export function CoverageText({ coverage }: { coverage: WordCoverage }) {
  const t = useTranslations('library.difficulty');
  return (
    <span data-testid="word-coverage">
      {t('coverage', { percent: Math.round(coverage.knownPercent), count: coverage.newWords })}
    </span>
  );
}

/** The CEFR level of a text, or the known-word coverage when the text has no rating. */
export default function DifficultyLabel({
  complexity,
  coverage,
}: {
  complexity?: TextComplexity | null;
  coverage?: WordCoverage;
}) {
  const t = useTranslations('library.difficulty');
  if (complexity) {
    return (
      <span
        title={t('levelHint', { level: complexity.level })}
        data-testid="cefr-level"
        className="rounded-md bg-[var(--primary-soft)] px-1.5 py-0.5 text-xs font-semibold text-primary"
      >
        {complexity.level}
      </span>
    );
  }
  if (!coverage) return null;
  return (
    <span className="text-xs text-muted-foreground">
      <CoverageText coverage={coverage} />
    </span>
  );
}
