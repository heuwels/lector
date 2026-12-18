import { useTranslations } from '@/i18n';
import { journalBadge } from '../utils';
import type { Correction, JournalEntry } from '@/lib/data-layer';

export default function StatusBadge({
  entry,
}: {
  entry: Pick<JournalEntry, 'status' | 'corrections'>;
}) {
  const t = useTranslations('journal.status');
  const badge = journalBadge(entry);
  const count = (entry.corrections as Correction[] | null)?.length ?? 0;

  if (badge === 'draft') {
    return (
      <span className="rounded-full bg-[var(--gold-soft)] px-2 py-0.5 text-xs font-medium text-[var(--gold-strong)]">
        {t('draft')}
      </span>
    );
  }
  if (badge === 'saved') {
    return (
      <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
        {t('finished')}
      </span>
    );
  }
  if (badge === 'perfect') {
    return (
      <span className="rounded-full bg-[color-mix(in_srgb,var(--primary)_14%,var(--card))] px-2 py-0.5 text-xs font-medium text-primary">
        {t('perfect')}
      </span>
    );
  }
  return (
    <span className="rounded-full bg-[color-mix(in_srgb,var(--primary)_14%,var(--card))] px-2 py-0.5 text-xs font-medium text-primary">
      {t('corrections', { count })}
    </span>
  );
}
