'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from '@/i18n';
import { lectorMode } from '@/lib/api-base';
import { buildInfo } from '@/lib/build-info';
import { getSetting, setSetting } from '@/lib/data-layer';
import {
  availableUpdate,
  compareVersions,
  getReleases,
  isVersion,
  LAST_SEEN_RELEASE_KEY,
  RELEASES_PAGE_URL,
  releaseOfBuild,
  type Release,
  unseenReleases,
} from '@/lib/releases';
import WhatsNewDialog, { type WhatsNewState } from './WhatsNewDialog';

/** localStorage key: the newer release whose update notice the learner closed. */
export const DISMISSED_UPDATE_KEY = 'lector-dismissed-update';

/**
 * What to do with the stored release and the release of this bundle.
 *
 * - `remember`: no release is stored. This is a new account, or the first
 *   bundle with this feature. Store the release and show nothing, because the
 *   learner did not update from an earlier release.
 * - `announce`: the bundle is newer than the stored release.
 * - `none`: the learner saw the notes of this release.
 */
export function noticeFor(lastSeen: unknown, current: string): 'remember' | 'announce' | 'none' {
  if (!isVersion(lastSeen)) return 'remember';
  return compareVersions(current, lastSeen) > 0 ? 'announce' : 'none';
}

let started = false;

/**
 * Tells the learner about a new release, once.
 *
 * After an update, a toast says that Lector has a new version. Its button
 * opens the release notes since the last release the learner saw. In
 * self-host, a toast tells the operator about a newer release on GitHub. It
 * never shows together with the first toast.
 */
export default function WhatsNew() {
  const t = useTranslations('shared.whatsNew');
  const [open, setOpen] = useState(false);
  const [releases, setReleases] = useState<Release[]>([]);
  const [state, setState] = useState<WhatsNewState>('loading');
  const [releasesUrl, setReleasesUrl] = useState(RELEASES_PAGE_URL);

  useEffect(() => {
    const current = releaseOfBuild(buildInfo.version);
    // A dev build with no tag, or a build with no version, has no notes.
    if (current === null || started) return;
    started = true;

    void (async () => {
      const lastSeen = await getSetting<unknown>(LAST_SEEN_RELEASE_KEY);
      // undefined means the read failed. Try again on the next page load.
      if (lastSeen === undefined) {
        started = false;
        return;
      }
      const notice = noticeFor(lastSeen, current);

      if (notice === 'remember') {
        await setSetting(LAST_SEEN_RELEASE_KEY, current).catch(() => {});
      }

      if (notice === 'announce') {
        // Store the release first, so the toast shows once only.
        await setSetting(LAST_SEEN_RELEASE_KEY, current).catch(() => {});
        toast(t('updated', { version: `v${current}` }), {
          id: 'whats-new',
          duration: Infinity,
          closeButton: true,
          action: {
            label: t('show'),
            onClick: () => {
              setOpen(true);
              void getReleases().then((body) => {
                setReleasesUrl(body.releasesUrl);
                setReleases(unseenReleases(body.releases, lastSeen as string, current));
                setState(body.available ? 'ready' : 'unavailable');
              });
            },
          },
        });
      }

      // One toast at a time. The update notice waits for the next page load.
      if (notice === 'announce' || lectorMode() !== 'selfhost') return;
      const body = await getReleases();
      const update = availableUpdate(body.releases, current);
      if (!update || localStorage.getItem(DISMISSED_UPDATE_KEY) === update.version) return;
      toast(t('updateAvailable', { version: update.tag }), {
        id: 'update-available',
        duration: Infinity,
        closeButton: true,
        description: t('updateAvailableHint'),
        action: {
          label: t('releaseNotes'),
          onClick: () => {
            localStorage.setItem(DISMISSED_UPDATE_KEY, update.version);
            window.open(update.url, '_blank', 'noopener,noreferrer');
          },
        },
        onDismiss: () => localStorage.setItem(DISMISSED_UPDATE_KEY, update.version),
      });
    })();
  }, [t]);

  return (
    <WhatsNewDialog
      open={open}
      onOpenChange={setOpen}
      releases={releases}
      state={state}
      releasesUrl={releasesUrl}
    />
  );
}

/** For tests. */
export function resetWhatsNewForTests(): void {
  started = false;
}
