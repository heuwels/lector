import { Button } from '@/components/ui/button';
import { useTranslations } from '@/i18n';
import type { JournalEntry } from '@/lib/data-layer';

export default function RevisionPanel({
  entry,
  value,
  onChange,
  onSave,
  isSaving,
  saveStatus,
}: {
  entry: JournalEntry;
  value: string;
  onChange: (text: string) => void;
  onSave: () => void;
  isSaving: boolean;
  saveStatus: string | null;
}) {
  const t = useTranslations('journal.revision');
  const showCorrected = !!entry.correctedBody && entry.correctedBody !== entry.body;

  return (
    <div className="flex h-full min-h-[24rem] flex-col">
      <div className="space-y-4 px-5 pt-4">
        <section>
          <h3 className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {t('yourText')}
          </h3>
          <p className="font-reading text-base leading-8 whitespace-pre-wrap text-muted-foreground">
            {entry.body}
          </p>
        </section>

        {showCorrected && (
          <section>
            <h3 className="mb-1 text-xs font-medium tracking-wide text-primary uppercase">
              {t('corrected')}
            </h3>
            <p className="font-reading text-base leading-8 whitespace-pre-wrap text-foreground">
              {entry.correctedBody}
            </p>
          </section>
        )}

        <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {t('heading')}
        </h3>
      </div>

      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t('placeholder')}
        className="min-h-[12rem] flex-1 resize-none bg-transparent px-5 py-1 font-reading text-base leading-8 text-foreground placeholder:text-muted-foreground focus:outline-none"
      />

      <div className="flex items-center justify-between gap-3 px-5 py-3">
        {saveStatus ? (
          <span className="text-xs text-primary">{saveStatus}</span>
        ) : (
          <span className="text-xs text-muted-foreground">{t('noModelNote')}</span>
        )}
        <Button type="button" onClick={onSave} disabled={isSaving || !value.trim()}>
          {isSaving ? t('saving') : t('save')}
        </Button>
      </div>
    </div>
  );
}
