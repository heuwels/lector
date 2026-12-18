import { Check } from 'lucide-react';
import { WordState } from '@/types';
import { useTranslations } from '@/i18n';

export default function StateIndicator({ state }: { state: WordState }) {
  const t = useTranslations('reader.stateIndicator');
  switch (state) {
    case 'new':
      return (
        <span className="inline-block h-3 w-3 rounded-full bg-[var(--w-new-bd)]" title={t('new')} />
      );
    case 'level1':
      return (
        <span
          className="inline-block h-3 w-3 rounded-full bg-[var(--w-l1-bd)]"
          title={t('level1')}
        />
      );
    case 'level2':
      return (
        <span
          className="inline-block h-3 w-3 rounded-full bg-[var(--w-l2-bd)]"
          title={t('level2')}
        />
      );
    case 'level3':
      return (
        <span
          className="inline-block h-3 w-3 rounded-full bg-[var(--w-l3-bd)]"
          title={t('level3')}
        />
      );
    case 'level4':
      return (
        <span
          className="inline-block h-3 w-3 rounded-full bg-[var(--w-l4-bd)]"
          title={t('level4')}
        />
      );
    case 'known':
      return (
        <Check className="h-4 w-4 text-primary" strokeWidth={3} aria-label={t('knownLabel')}>
          <title>{t('known')}</title>
        </Check>
      );
    case 'ignored':
      return (
        <span className="inline-block h-0.5 w-3 rounded bg-muted-foreground" title={t('ignored')} />
      );
    default:
      return null;
  }
}
