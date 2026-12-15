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

export interface MarkRemainingKnownProps {
  /** Folded keys of the lesson words that still render as new. */
  words: string[];
  /** Resolves when the save ends. The control stays disabled until then. */
  onConfirm: (words: string[]) => Promise<void>;
  /** When set, the control is disabled and shows this text as its title. */
  blockedReason?: string | null;
}

export function newWordLabel(count: number): string {
  return count === 1 ? '1 new word' : `${count} new words`;
}

export default function MarkRemainingKnown({
  words,
  onConfirm,
  blockedReason,
}: MarkRemainingKnownProps) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  // The dialog keeps the list it opened with, so the count and the write agree.
  const [pending, setPending] = useState<string[]>([]);
  const count = words.length;
  const disabled = saving || count === 0 || !!blockedReason;
  const title = saving
    ? 'Saving the known words'
    : blockedReason || (count === 0 ? 'No new words remain' : 'Mark remaining as known');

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
        aria-label="Mark remaining as known"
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
          <DialogTitle>Mark remaining as known</DialogTitle>
          <DialogDescription className="mt-2">
            Lector marks{' '}
            <span className="font-medium text-foreground" data-testid="mark-remaining-known-count">
              {newWordLabel(pending.length)}
            </span>{' '}
            in this lesson as known. Words with a level, known words, and ignored words do not
            change.
          </DialogDescription>
          <div className="mt-6 flex justify-end gap-3">
            <DialogClose
              type="button"
              className={buttonVariants({ variant: 'ghost' })}
              data-testid="mark-remaining-known-cancel"
            >
              Cancel
            </DialogClose>
            <Button onClick={() => void confirm()} data-testid="mark-remaining-known-confirm">
              Mark as known
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
