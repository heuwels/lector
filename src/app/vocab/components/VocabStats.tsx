import { useTranslations } from '@/i18n';
import { knownGapNote, type VocabTileCounts } from './vocab-counts';

export default function VocabStats({ counts }: { counts: VocabTileCounts }) {
  const t = useTranslations('vocab.stats');
  const note = knownGapNote(counts);

  return (
    <div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg bg-muted p-3" data-testid="vocab-tile-saved">
          <div className="text-2xl font-bold text-foreground">{counts.saved}</div>
          <div className="text-sm text-muted-foreground">{t('saved')}</div>
        </div>
        <div className="rounded-lg bg-[var(--gold-soft)] p-3" data-testid="vocab-tile-learning">
          <div className="text-2xl font-bold text-[var(--gold-strong)]">{counts.learning}</div>
          <div className="text-sm text-[var(--gold-strong)]">{t('learning')}</div>
        </div>
        <div className="rounded-lg bg-[var(--primary-soft)] p-3" data-testid="vocab-tile-known">
          <div className="text-2xl font-bold text-primary" data-testid="vocab-known-count">
            {counts.known}
          </div>
          <div className="text-sm text-primary">{t('known')}</div>
        </div>
        <div className="rounded-lg bg-muted p-3" data-testid="vocab-tile-ignored">
          <div className="text-2xl font-bold text-muted-foreground">{counts.ignored}</div>
          <div className="text-sm text-muted-foreground">{t('ignored')}</div>
        </div>
      </div>
      {note && (
        <p className="mt-2 text-sm text-muted-foreground" data-testid="vocab-known-note">
          {note}
        </p>
      )}
    </div>
  );
}
