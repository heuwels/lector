import { useTranslations } from '@/i18n';
import { JournalEntry } from '@/lib/data-layer';
import CorrectionBadge from './CorrectionBadge';
import HighlightedText from './HighlightedText';

export default function CorrectionView({ entry }: { entry: JournalEntry }) {
  const t = useTranslations('journal.corrections');
  const corrections = entry.corrections ?? [];

  return (
    <div className="space-y-6 px-5 py-4">
      <div>
        <h3 className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {t('yourText')}
        </h3>
        <div className="font-reading text-base leading-8 whitespace-pre-wrap">
          <HighlightedText body={entry.body} corrections={corrections} />
        </div>
        {corrections.length > 0 && (
          <p className="mt-2 text-xs text-muted-foreground">{t('hint')}</p>
        )}
      </div>

      {entry.correctedBody && entry.correctedBody !== entry.body && (
        <div>
          <h3 className="mb-1 text-xs font-medium tracking-wide text-primary uppercase">
            {t('corrected')}
          </h3>
          <div className="font-reading text-base leading-8 whitespace-pre-wrap text-foreground">
            {entry.correctedBody}
          </div>
        </div>
      )}

      {corrections.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {t('count', { count: corrections.length })}
          </span>
          {corrections.map((correction, index) => (
            <CorrectionBadge key={index} type={correction.type} />
          ))}
        </div>
      ) : (
        <p className="font-reading text-base leading-8 text-primary">{t('perfect')}</p>
      )}
    </div>
  );
}
