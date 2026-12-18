import { Button } from '@/components/ui/button';
import { useTranslations } from '@/i18n';
import { getTranslator } from '@/i18n/translator';
import type { PipelineStatus, SaveFailure } from '../save-pipeline';

/** Why a save failed, in words for the learner. */
export function failureText(failure: SaveFailure, keptOnDevice: boolean): string {
  const t = getTranslator('journal.saveFailure');
  const kept = keptOnDevice ? 'yes' : 'no';
  switch (failure.kind) {
    case 'offline':
      return t('offline', { kept });
    case 'signed-out':
      return t('signedOut', { kept });
    case 'subscription':
      return t('subscription', { kept });
    case 'plan-limit':
      return t('planLimit', { kept });
    case 'conflict':
      return t('conflict');
    case 'refused':
      return t('refused', { reason: failure.message, kept });
  }
}

export default function SaveState({
  status,
  keptOnDevice,
  onRetry,
  onSignIn,
  onBilling,
  onLoadTheirs,
  onKeepMine,
}: {
  status: PipelineStatus;
  keptOnDevice: boolean;
  onRetry: () => void;
  onSignIn: () => void;
  onBilling: () => void;
  onLoadTheirs: () => void;
  onKeepMine: () => void;
}) {
  const t = useTranslations('journal.saveState');
  if (status.state === 'idle' || status.state === 'finished') return null;
  if (status.state === 'saving') return <span>{t('saving')}</span>;
  if (status.state === 'saved') return <span className="text-primary">{t('saved')}</span>;
  if (status.state === 'dirty') return <span>{t('dirty')}</span>;

  const { failure } = status;
  return (
    <span
      role="alert"
      data-testid="journal-save-failure"
      className="flex flex-wrap items-center gap-2 text-destructive"
    >
      <span>{failureText(failure, keptOnDevice)}</span>
      {failure.kind === 'conflict' ? (
        <>
          <Button size="sm" variant="secondary" onClick={onLoadTheirs}>
            {t('loadTheirs')}
          </Button>
          <Button size="sm" variant="secondary" onClick={onKeepMine}>
            {t('keepMine')}
          </Button>
        </>
      ) : failure.kind === 'signed-out' ? (
        <Button size="sm" variant="secondary" onClick={onSignIn}>
          {t('signIn')}
        </Button>
      ) : failure.kind === 'subscription' ? (
        <Button size="sm" variant="secondary" onClick={onBilling}>
          {t('openBilling')}
        </Button>
      ) : (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          {t('retry')}
        </Button>
      )}
    </span>
  );
}
