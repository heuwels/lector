'use client';

import { type ReactNode, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import WhatsNewDialog, { type WhatsNewState } from '@/components/WhatsNew/WhatsNewDialog';
import { useTranslations } from '@/i18n';
import { lectorMode } from '@/lib/api-base';
import {
  buildInfo,
  commitShort,
  commitUrl,
  formatBuildTime,
  formatBuildVersion,
  isKnown,
  relativeBuildAge,
} from '@/lib/build-info';
import {
  availableUpdate,
  compareVersions,
  getReleases,
  type Release,
  RELEASES_PAGE_URL,
  releaseOfBuild,
} from '@/lib/releases';

/** The number of releases the About panel shows in "What's new". */
const RECENT_RELEASES = 5;

function Row({
  label,
  mono = true,
  children,
}: {
  label: string;
  mono?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={`text-right text-foreground ${mono ? 'font-mono' : ''}`}>{children}</dd>
    </div>
  );
}

export default function VersionInfo() {
  const { version, commit, buildTime } = buildInfo;
  const href = commitUrl(commit);
  const built = formatBuildTime(buildTime);
  const t = useTranslations('settings.about');

  // Relative age depends on the current time, so compute it after mount — this
  // keeps it out of the server-rendered HTML and avoids a hydration mismatch.
  const [age, setAge] = useState('');
  useEffect(() => {
    setAge(relativeBuildAge(buildTime, Date.now()));
  }, [buildTime]);

  const current = releaseOfBuild(version);
  const selfhost = lectorMode() === 'selfhost';
  const [releases, setReleases] = useState<Release[]>([]);
  const [state, setState] = useState<WhatsNewState>('loading');
  const [releasesUrl, setReleasesUrl] = useState(RELEASES_PAGE_URL);
  const [open, setOpen] = useState(false);

  // Self-host reads the releases at once, for the update row. Cloud reads
  // them when the learner opens "What's new".
  const load = () =>
    getReleases().then((body) => {
      setReleases(body.releases);
      setReleasesUrl(body.releasesUrl);
      setState(body.available ? 'ready' : 'unavailable');
    });
  useEffect(() => {
    if (selfhost) void load();
  }, [selfhost]);

  const update = current && state === 'ready' ? availableUpdate(releases, current) : null;
  // The notes of this build and the releases before it. A newer release is
  // not in this build, so the update row links to it.
  const shown = current
    ? releases.filter((r) => compareVersions(r.version, current) <= 0).slice(0, RECENT_RELEASES)
    : releases.slice(0, RECENT_RELEASES);

  return (
    <section className="panel p-6">
      <h2 className="mb-4 text-lg font-semibold text-foreground">{t('heading')}</h2>
      <dl className="space-y-3 text-sm">
        {/*
          "Build", not "Version", because one row covers two cases. A release
          image reads as the tag exactly, e.g. "v3.10.0". A cloud deploy goes
          out by commit SHA, so it reads as "v3.10.0 +3".
        */}
        <Row label={t('build')}>{formatBuildVersion(version)}</Row>
        {isKnown(commit) && (
          <Row label={t('commit')}>
            {href ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:underline"
              >
                {commitShort(commit)}
              </a>
            ) : (
              commitShort(commit)
            )}
          </Row>
        )}
        {built && (
          <Row label={t('built')} mono={false}>
            {built}
            {age && <span className="text-muted-foreground"> ({age})</span>}
          </Row>
        )}
        {selfhost && current && state === 'ready' && (
          <Row label={t('update')} mono={false}>
            {update ? (
              <a
                href={update.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:underline"
                data-testid="update-available"
              >
                {t('updateAvailable', { version: update.tag })}
              </a>
            ) : (
              <span data-testid="up-to-date">{t('upToDate')}</span>
            )}
          </Row>
        )}
      </dl>
      <Button
        variant="outline"
        size="sm"
        className="mt-4"
        data-testid="open-whats-new"
        onClick={() => {
          setOpen(true);
          if (state !== 'ready') void load();
        }}
      >
        {t('whatsNew')}
      </Button>
      <WhatsNewDialog
        open={open}
        onOpenChange={setOpen}
        releases={shown}
        state={state}
        releasesUrl={releasesUrl}
      />
    </section>
  );
}
