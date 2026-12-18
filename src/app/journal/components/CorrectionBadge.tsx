import { useTranslations } from '@/i18n';
import { correctionTypeLabels } from '../constants';

export default function CorrectionBadge({ type }: { type: string }) {
  const t = useTranslations('journal.correctionTypes');
  // `Object.hasOwn` keeps a type such as `constructor` from the model away from the prototype.
  const info = Object.hasOwn(correctionTypeLabels, type) ? correctionTypeLabels[type] : null;
  const className = info ? info.className : 'bg-muted text-muted-foreground';
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${className}`}>
      {info ? t(info.labelKey) : type}
    </span>
  );
}
