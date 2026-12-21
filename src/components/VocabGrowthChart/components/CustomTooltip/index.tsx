import { useTranslations } from '@/i18n';
import type { CustomTooltipProps } from './types';

export default function CustomTooltip({ active, payload, label }: CustomTooltipProps) {
  const t = useTranslations('stats.vocabGrowth');
  if (!active || !payload || payload.length === 0) return null;

  return (
    <div className="rounded-lg border border-border bg-popover p-3 shadow-xl">
      <p className="mb-2 text-sm text-muted-foreground">{label}</p>
      {payload.map((entry, index) => (
        <p key={index} className="text-sm" style={{ color: entry.color }}>
          {t.rich('tooltipRow', {
            series: t(`series.${entry.dataKey}`),
            count: entry.value,
            label: (chunks) => <span>{chunks}</span>,
            value: (chunks) => <span className="font-semibold">{chunks}</span>,
          })}
        </p>
      ))}
    </div>
  );
}
