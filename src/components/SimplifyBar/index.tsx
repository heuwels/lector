'use client';

import { LoaderCircle, RotateCcw, TriangleAlert, WandSparkles } from 'lucide-react';
import type { ReaderVersion } from '@/app/read/useSimplifiedLesson';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/i18n';
import { hasSimplifiedText, isSimplifying, simplifyProgress } from '@/lib/simplified-lesson';
import type { SimplifiedLesson } from '@/types';

const VERSIONS = ['original', 'simplified'] as const;

/** Progress, the version toggle, and the retry for the simplified text of a lesson. */
export default function SimplifyBar({
  simplified,
  version,
  onChoose,
  onSimplify,
}: {
  simplified: SimplifiedLesson;
  version: ReaderVersion;
  onChoose: (version: ReaderVersion) => void;
  onSimplify: () => void;
}) {
  const t = useTranslations('reader.simplify');
  const running = isSimplifying(simplified);
  const stopped = simplified.status === 'error' || simplified.status === 'limit';
  const hasText = hasSimplifiedText(simplified);
  if (!running && !stopped && !hasText) return null;

  const { coverage, hasMore } = simplified;
  const action = stopped ? 'retry' : hasMore ? 'more' : 'again';
  return (
    <div
      data-testid="simplify-bar"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-2 text-sm text-muted-foreground print:hidden"
    >
      {running && (
        <p role="status" className="flex items-center gap-2">
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
          {t('running', { percent: simplifyProgress(simplified) })}
        </p>
      )}
      {hasText && (
        <div
          role="group"
          aria-label={t('version')}
          className="flex rounded-lg border border-border p-0.5"
        >
          {VERSIONS.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={version === option}
              onClick={() => onChoose(option)}
              data-testid={`version-${option}`}
              className="rounded-md px-3 py-1.5 font-medium transition-colors hover:text-foreground aria-pressed:bg-[var(--primary-soft)] aria-pressed:text-primary"
            >
              {t(option)}
            </button>
          ))}
        </div>
      )}
      {hasText && coverage && (
        <span data-testid="simplify-coverage">
          {t('coverage', { percent: Math.round(coverage[version]) })}
        </span>
      )}
      {hasText && version === 'simplified' && (
        <span data-testid="simplify-ai-note">{t('aiNote')}</span>
      )}
      {stopped && (
        <p role="status" className="flex items-center gap-2 text-destructive">
          <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          {t(simplified.status === 'limit' ? 'limitReached' : 'failed')}
        </p>
      )}
      {!running && simplified.canSimplify && (
        <Button
          variant="ghost"
          size="sm"
          onClick={onSimplify}
          data-testid="simplify-again"
          className="ml-auto"
        >
          {hasMore ? <WandSparkles className="h-4 w-4" /> : <RotateCcw className="h-4 w-4" />}
          <span className={action === 'again' ? 'sr-only sm:not-sr-only' : undefined}>
            {t(action)}
          </span>
        </Button>
      )}
    </div>
  );
}
