'use client';

import { useState } from 'react';
import { CheckCheck, LoaderCircle } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { useTranslations } from '@/i18n';

export interface MarkRemainingKnownProps {
  /** Folded keys of the lesson words that still render as new. */
  words: string[];
  /** Resolves when the save ends. The control stays disabled until then. */
  onConfirm: (words: string[]) => Promise<void>;
  /** When set, the control is disabled and shows this text as its title. */
  blockedReason?: string | null;
}

export default function MarkRemainingKnown({
  words,
  onConfirm,
  blockedReason,
}: MarkRemainingKnownProps) {
  const t = useTranslations('reader.markRemaining');
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  // The dialog keeps the list it opened with, so the count and the write agree.
  const [pending, setPending] = useState<string[]>([]);
  const count = words.length;
  const disabled = saving || count === 0 || !!blockedReason;
  const title = saving
    ? t('saving')
    : blockedReason || (count === 0 ? t('noneRemain') : t('action'));

  const confirm = async () => {
    setOpen(false);
    setSaving(true);
    try {
      await onConfirm(pending);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setPending(words);
          setOpen(true);
        }}
        disabled={disabled}
        aria-busy={saving || undefined}
        title={title}
        aria-label={t('action')}
        data-testid="mark-remaining-known"
        className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
      >
        {saving ? (
          <LoaderCircle className="h-5 w-5 animate-spin" />
        ) : (
          <CheckCheck className="h-5 w-5" />
        )}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md p-6" data-testid="mark-remaining-known-dialog">
          <DialogTitle>{t('action')}</DialogTitle>
          <DialogDescription className="mt-2">
            {t.rich('description', {
              count: pending.length,
              words: (chunks) => (
                <span
                  className="font-medium text-foreground"
                  data-testid="mark-remaining-known-count"
                >
                  {chunks}
                </span>
              ),
            })}
          </DialogDescription>
          <div className="mt-6 flex justify-end gap-3">
            <DialogClose
              type="button"
              className={buttonVariants({ variant: 'ghost' })}
              data-testid="mark-remaining-known-cancel"
            >
              {t('cancel')}
            </DialogClose>
            <Button onClick={() => void confirm()} data-testid="mark-remaining-known-confirm">
              {t('confirm')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
