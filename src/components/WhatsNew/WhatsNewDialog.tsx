'use client';

import { ExternalLink, X } from 'lucide-react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { useFormatter, useTranslations } from '@/i18n';
import { lectorMode } from '@/lib/api-base';
import { type Release, withoutSelfHostSection } from '@/lib/releases';

// Release notes come from GitHub, so the elements get their styles here. The
// app has no typography plugin.
const markdown: Components = {
  h2: (props) => <h4 className="mt-4 mb-2 text-sm font-semibold text-foreground" {...props} />,
  h3: (props) => <h5 className="mt-3 mb-1 text-sm font-semibold text-foreground" {...props} />,
  p: (props) => <p className="my-2" {...props} />,
  ul: (props) => <ul className="my-2 list-disc space-y-1 pl-5" {...props} />,
  ol: (props) => <ol className="my-2 list-decimal space-y-1 pl-5" {...props} />,
  a: (props) => (
    <a
      className="text-primary hover:underline"
      target="_blank"
      rel="noopener noreferrer"
      {...props}
    />
  ),
  code: (props) => <code className="rounded bg-muted px-1 font-mono text-xs" {...props} />,
  pre: (props) => (
    <pre className="my-2 overflow-x-auto rounded bg-muted p-2 font-mono text-xs" {...props} />
  ),
  table: (props) => (
    <div className="my-2 overflow-x-auto">
      <table className="text-xs" {...props} />
    </div>
  ),
  th: (props) => <th className="px-2 py-1 text-left font-semibold" {...props} />,
  td: (props) => <td className="border-t border-border px-2 py-1" {...props} />,
  // Release notes never need an image, and an image is a request to a third party.
  img: () => null,
};

const DATE_FORMAT = { dateStyle: 'long' } as const;

export type WhatsNewState = 'loading' | 'ready' | 'unavailable';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  releases: Release[];
  state: WhatsNewState;
  releasesUrl: string;
}

export default function WhatsNewDialog({
  open,
  onOpenChange,
  releases,
  state,
  releasesUrl,
}: Props) {
  const t = useTranslations('shared.whatsNew');
  const format = useFormatter();
  const cloud = lectorMode() === 'cloud';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="whats-new-dialog"
        className="flex max-h-[85vh] max-w-2xl flex-col rounded-lg"
      >
        <div className="flex items-start justify-between border-b border-border p-5">
          <DialogTitle className="text-xl font-bold">{t('title')}</DialogTitle>
          <DialogClose
            className="rounded-full p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            aria-label={t('close')}
          >
            <X className="h-5 w-5" />
          </DialogClose>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5 text-sm text-foreground">
          {state === 'loading' && (
            <div className="flex justify-center py-8">
              <Spinner />
            </div>
          )}
          {state !== 'loading' && releases.length === 0 && (
            <p className="text-muted-foreground" data-testid="whats-new-unavailable">
              {t('unavailable')}
            </p>
          )}
          {state === 'ready' &&
            releases.map((release) => {
              const date = Date.parse(release.publishedAt);
              return (
                <article
                  key={release.tag}
                  className="mb-6 last:mb-0"
                  data-testid="whats-new-release"
                >
                  <h3 className="text-base font-semibold text-foreground">
                    {release.title ? `${release.tag} · ${release.title}` : release.tag}
                  </h3>
                  {!Number.isNaN(date) && (
                    <p className="text-xs text-muted-foreground">
                      {format.dateTime(new Date(date), DATE_FORMAT)}
                    </p>
                  )}
                  <div className="text-muted-foreground">
                    <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdown}>
                      {cloud ? withoutSelfHostSection(release.body) : release.body}
                    </ReactMarkdown>
                  </div>
                </article>
              );
            })}
        </div>

        <div className="border-t border-border p-4 text-sm">
          <a
            href={releasesUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-primary hover:underline"
          >
            {t('allReleases')}
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>
      </DialogContent>
    </Dialog>
  );
}
