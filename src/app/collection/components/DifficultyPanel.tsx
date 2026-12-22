import { LoaderCircle, RotateCcw, TriangleAlert } from 'lucide-react';
import { CoverageText } from '@/components/DifficultyLabel';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/i18n';
import { isRatingInProgress, passageRange } from '@/lib/text-complexity';
import type { Collection, WordCoverage } from '@/types';

export default function DifficultyPanel({
  collection,
  coverage,
  onAnalyse,
}: {
  collection: Collection;
  coverage: WordCoverage | null;
  onAnalyse: () => void;
}) {
  const t = useTranslations('library.difficulty');
  const { complexity, complexityStatus } = collection;
  const inProgress = isRatingInProgress(collection);
  const failed = complexityStatus === 'error';
  const canStart = Boolean(collection.canAnalyse) && !inProgress;
  if (!complexity && !coverage && !inProgress && !failed && !canStart) return null;

  const range = complexity ? passageRange(complexity.passages) : null;
  const aspects = complexity
    ? [
        { key: 'grammar', label: t('grammar'), ...complexity.grammar },
        { key: 'vocabulary', label: t('vocabulary'), ...complexity.vocabulary },
      ]
    : [];

  return (
    <section
      aria-label={t('heading')}
      data-testid="difficulty-panel"
      className="mt-4 rounded-xl border border-border bg-card p-4 text-sm"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="font-medium text-foreground">{t('heading')}</h2>
        {complexity && (
          <span
            data-testid="cefr-level"
            className="rounded-md bg-[var(--primary-soft)] px-2 py-0.5 font-semibold text-primary"
          >
            {complexity.level}
          </span>
        )}
        {range && (
          <span className="text-muted-foreground">
            {t('range', { lowest: range.lowest, highest: range.highest })}
          </span>
        )}
        {!complexity && coverage && (
          <span className="text-muted-foreground">
            <CoverageText coverage={coverage} />
          </span>
        )}
        {canStart && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onAnalyse}
            data-testid="analyse-level"
            className="ml-auto"
          >
            {(complexity || failed) && <RotateCcw className="h-4 w-4" />}
            {failed ? t('retry') : complexity ? t('analyseAgain') : t('analyse')}
          </Button>
        )}
      </div>

      {inProgress && (
        <p role="status" className="mt-2 flex items-center gap-2 text-muted-foreground">
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
          {t('analysing')}
        </p>
      )}
      {failed && (
        <p role="status" className="mt-2 flex items-center gap-2 text-destructive">
          <TriangleAlert className="h-4 w-4" aria-hidden="true" />
          {t('failed')}
        </p>
      )}

      {aspects.length > 0 && (
        <dl className="mt-3 space-y-2">
          {aspects.map((aspect) => (
            <div key={aspect.key}>
              <dt className="font-medium text-foreground">
                {t('aspect', { name: aspect.label, level: aspect.level })}
              </dt>
              {aspect.note && <dd className="text-muted-foreground">{aspect.note}</dd>}
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
