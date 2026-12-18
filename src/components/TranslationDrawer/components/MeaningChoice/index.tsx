'use client';

import { useId } from 'react';
import clsx from 'clsx';
import { useTranslations } from '@/i18n';
import type { TranslationDrawerProps } from '../../types';

type Props = NonNullable<TranslationDrawerProps['meaning']> & { isStreaming: boolean };

/**
 * The meaning that Lector saves with the word (#621). When the drawer has a dictionary
 * entry and an AI translation, the user selects one of them or writes text. Known, a
 * level, or Save accepts the selection.
 */
export default function MeaningChoice({
  dictionary,
  ai,
  custom,
  choice,
  onChoose,
  onCustomChange,
  onCustomCommit,
  isStreaming,
}: Props) {
  const t = useTranslations('reader.drawer.meaning');
  const name = useId();

  const option = (value: 'dictionary' | 'ai', label: string, text: string) => (
    <label
      className={clsx(
        'flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm transition-colors',
        choice === value
          ? 'border-primary bg-[var(--primary-soft)]'
          : 'border-border hover:bg-accent',
      )}
      data-testid={`meaning-option-${value}`}
    >
      <input
        type="radio"
        name={name}
        className="mt-1 accent-[var(--primary)]"
        checked={choice === value}
        disabled={isStreaming}
        onChange={() => onChoose(value)}
      />
      <span className="min-w-0 flex-1">
        <span className="block text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
          {label}
        </span>
        <span className="line-clamp-3 break-words text-foreground">{text}</span>
      </span>
    </label>
  );

  const dictionaryOption = dictionary ? option('dictionary', t('dictionary'), dictionary) : null;
  const aiOption = ai ? option('ai', t('ai'), ai) : null;

  const customInput = (
    <input
      type="text"
      value={custom}
      maxLength={500}
      placeholder={t('customPlaceholder')}
      aria-label={t('customPlaceholder')}
      data-testid="meaning-custom-input"
      className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
      onFocus={() => {
        if (choice !== 'custom' && custom.trim()) onChoose('custom');
      }}
      onChange={(event) => onCustomChange(event.target.value)}
      onBlur={onCustomCommit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
    />
  );

  // With one meaning on the screen there is nothing to select. The free text entry is then
  // the only control, and empty text keeps the meaning that the drawer shows.
  if (!dictionary || !ai) {
    return (
      <section className="border-b border-border px-4 py-3" data-testid="meaning-choice">
        <label className="block text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
          {t('customHeading')}
          {customInput}
        </label>
      </section>
    );
  }

  return (
    <section className="border-b border-border px-4 py-3" data-testid="meaning-choice">
      <fieldset className="space-y-2">
        <legend className="mb-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
          {t('heading')}
        </legend>
        {dictionaryOption}
        {aiOption}
        <label
          className={clsx(
            'flex items-start gap-2 rounded-lg border px-3 py-2 text-sm transition-colors',
            choice === 'custom' ? 'border-primary bg-[var(--primary-soft)]' : 'border-border',
          )}
          data-testid="meaning-option-custom"
        >
          <input
            type="radio"
            name={name}
            className="mt-1 accent-[var(--primary)]"
            checked={choice === 'custom'}
            onChange={() => onChoose('custom')}
            aria-label={t('custom')}
          />
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              {t('custom')}
            </span>
            {customInput}
          </span>
        </label>
      </fieldset>
    </section>
  );
}
