import { SETTINGS_KEYS } from '@/app/settings/constants';
import { FOLLOW_PREFS_DEFAULTS, parseFollowPrefs, type FollowPrefs } from '@/lib/transcript-follow';

// Browser storage for the transcript follow preferences (#827).
//
// localStorage, not a server setting: how the reader follows a video is a
// property of the screen and the learner's habit, like the annotation mode and
// the reader typography — not of the account.

const FOLLOW_PREF_KEYS: Record<keyof FollowPrefs, string> = {
  mode: SETTINGS_KEYS.YT_FOLLOW_MODE,
  stopAfter: SETTINGS_KEYS.YT_STOP_AFTER,
  pauseOnLookup: SETTINGS_KEYS.YT_PAUSE_ON_LOOKUP,
};

const FOLLOW_CHANGE_EVENT = 'lector-yt-follow-change';

// `useSyncExternalStore` compares snapshots by identity, so parsing on every
// read would loop forever. Cache the parse against the raw string it came from.
let cachedRaw: string | null = null;
let cached: FollowPrefs = FOLLOW_PREFS_DEFAULTS;

function readValues(): Partial<Record<keyof FollowPrefs, string | null>> {
  const values: Partial<Record<keyof FollowPrefs, string | null>> = {};
  for (const key of Object.keys(FOLLOW_PREF_KEYS) as (keyof FollowPrefs)[]) {
    values[key] = window.localStorage.getItem(FOLLOW_PREF_KEYS[key]);
  }
  return values;
}

export function subscribeToFollowPrefs(callback: () => void): () => void {
  window.addEventListener('storage', callback);
  window.addEventListener(FOLLOW_CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(FOLLOW_CHANGE_EVENT, callback);
  };
}

export function readFollowPrefs(): FollowPrefs {
  if (typeof window === 'undefined') return FOLLOW_PREFS_DEFAULTS;
  const values = readValues();
  const raw = `${values.mode ?? ''}|${values.stopAfter ?? ''}|${values.pauseOnLookup ?? ''}`;
  if (raw === cachedRaw) return cached;
  cachedRaw = raw;
  cached = parseFollowPrefs(values);
  return cached;
}

/** SSR and the hydration pass both need a stable object with no storage read. */
export function serverFollowPrefs(): FollowPrefs {
  return FOLLOW_PREFS_DEFAULTS;
}

export function writeFollowPref<K extends keyof FollowPrefs>(key: K, value: FollowPrefs[K]): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(FOLLOW_PREF_KEYS[key], String(value));
  // The storage event only fires in the OTHER tabs, so tell this one directly.
  window.dispatchEvent(new Event(FOLLOW_CHANGE_EVENT));
}
