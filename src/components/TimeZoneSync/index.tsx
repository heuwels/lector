'use client';

import { useEffect } from 'react';
import { markTimeZoneSaved } from '@/lib/api-base';
import { getSetting, setSetting } from '@/lib/data-layer';
import { isValidTimeZone } from '@/lib/dates';

/** Saves this device's zone as the `timezone` setting when the setting is empty. */
export async function syncTimeZoneSetting(): Promise<void> {
  const saved = await getSetting<string | null>('timezone');
  // undefined means the read failed: do not overwrite a zone we could not see.
  if (saved === undefined) return;
  if (typeof saved === 'string' && isValidTimeZone(saved)) {
    markTimeZoneSaved();
    return;
  }
  await setSetting('timezone', Intl.DateTimeFormat().resolvedOptions().timeZone);
  markTimeZoneSaved();
}

let sync: Promise<void> | null = null;

export default function TimeZoneSync() {
  useEffect(() => {
    sync ??= syncTimeZoneSetting().catch(() => {
      sync = null;
    });
  }, []);
  return null;
}
