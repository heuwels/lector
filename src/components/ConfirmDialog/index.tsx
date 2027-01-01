'use client';

import { useSyncExternalStore } from 'react';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { useTranslations } from '@/i18n';
import {
  answerConfirm,
  getConfirmState,
  subscribeConfirm,
  type ConfirmRequest,
} from '@/lib/confirm';

/** Render this inside a parent dialog when the question comes from that dialog. */
export function ConfirmDialog({
  open,
  message,
  confirmLabel,
  destructive = true,
  onAnswer,
}: ConfirmRequest & { open: boolean; onAnswer: (accepted: boolean) => void }) {
  const t = useTranslations('common.actions');

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onAnswer(false)}>
      <DialogContent className="max-w-md p-6" data-testid="confirm-dialog">
        <DialogTitle>{confirmLabel}</DialogTitle>
        <DialogDescription className="mt-2 break-words">{message}</DialogDescription>
        <div className="mt-6 flex justify-end gap-3">
          <DialogClose
            type="button"
            className={buttonVariants({ variant: 'ghost' })}
            data-testid="confirm-dialog-cancel"
          >
            {t('cancel')}
          </DialogClose>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            onClick={() => onAnswer(true)}
            data-testid="confirm-dialog-accept"
          >
            {confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const SERVER_STATE = { request: null, open: false };

/** Shows the questions from `confirmDialog`. Mounted once, in the root layout. */
export default function ConfirmDialogHost() {
  const { request, open } = useSyncExternalStore(
    subscribeConfirm,
    getConfirmState,
    () => SERVER_STATE,
  );

  if (!request) return null;

  return <ConfirmDialog {...request} open={open} onAnswer={answerConfirm} />;
}
