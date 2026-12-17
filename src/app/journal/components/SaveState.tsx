import { Button } from '@/components/ui/button';
import type { PipelineStatus, SaveFailure } from '../save-pipeline';

/** Why a save failed, in words for the learner. */
export function failureText(failure: SaveFailure, keptOnDevice: boolean): string {
  const kept = keptOnDevice
    ? 'The text stays on this device.'
    : 'This device cannot keep a copy. Do not close the tab.';
  switch (failure.kind) {
    case 'offline':
      return `Not saved. There is no connection. ${kept}`;
    case 'signed-out':
      return `Not saved. Your session ended. ${kept}`;
    case 'subscription':
      return `Not saved. Your subscription is not active. ${kept}`;
    case 'plan-limit':
      return `Not saved. You reached a plan limit. ${kept}`;
    case 'conflict':
      return 'This page changed in another tab or on another device.';
    case 'refused':
      return `Not saved. The server refused the text (${failure.message}). ${kept}`;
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
  if (status.state === 'idle' || status.state === 'finished') return null;
  if (status.state === 'saving') return <span>Saving…</span>;
  if (status.state === 'saved') return <span className="text-primary">Draft saved</span>;
  if (status.state === 'dirty') return <span>Unsaved changes</span>;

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
            Load the newer version
          </Button>
          <Button size="sm" variant="secondary" onClick={onKeepMine}>
            Keep my text
          </Button>
        </>
      ) : failure.kind === 'signed-out' ? (
        <Button size="sm" variant="secondary" onClick={onSignIn}>
          Sign in
        </Button>
      ) : failure.kind === 'subscription' ? (
        <Button size="sm" variant="secondary" onClick={onBilling}>
          Open billing
        </Button>
      ) : (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      )}
    </span>
  );
}
