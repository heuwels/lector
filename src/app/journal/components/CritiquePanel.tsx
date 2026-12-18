import { useTranslations } from '@/i18n';
import type { JournalCritique } from '@/lib/data-layer';

export default function CritiquePanel({ critique }: { critique: JournalCritique | null }) {
  const t = useTranslations('journal.critique');
  if (!critique) {
    return (
      <div className="px-5 py-6 font-reading text-base leading-8 text-muted-foreground">
        {t('none')}
      </div>
    );
  }

  return (
    <div className="grid gap-6 px-5 py-6 sm:grid-cols-2">
      <section>
        <h3 className="mb-3 text-xs font-medium tracking-wide text-primary uppercase">
          {t('strengths')}
        </h3>
        <ul className="space-y-3">
          {critique.strengths.map((item, index) => (
            <li key={index} className="font-reading text-base leading-8 text-foreground">
              {item}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3 className="mb-3 text-xs font-medium tracking-wide text-clay uppercase">
          {t('weaknesses')}
        </h3>
        <ul className="space-y-3">
          {critique.weaknesses.map((item, index) => (
            <li key={index} className="font-reading text-base leading-8 text-foreground">
              {item}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
