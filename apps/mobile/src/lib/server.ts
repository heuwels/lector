import * as SecureStore from 'expo-secure-store';

export { normalizeServerUrl } from './server-url';

/** Lector Cloud. A self-hosted server has its own address. */
export const CLOUD_URL = 'https://app.lector.dev';

const KEY = 'lector-server-url';

/**
 * True when the address serves the Lector web app. Every Lector UI serves
 * /__env.js, which sets window.__ENV__ (see docker-entrypoint.sh).
 */
export async function isLectorServer(origin: string, timeoutMs = 8000): Promise<boolean> {
  try {
    const res = await fetch(`${origin}/__env.js`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return false;
    return (await res.text()).includes('window.__ENV__');
  } catch {
    return false;
  }
}

export async function loadServerUrl(): Promise<string | null> {
  return SecureStore.getItemAsync(KEY);
}

export async function saveServerUrl(origin: string): Promise<void> {
  await SecureStore.setItemAsync(KEY, origin);
}

export async function clearServerUrl(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY);
}
