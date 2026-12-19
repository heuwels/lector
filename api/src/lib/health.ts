import type { Context } from 'hono';
import { checkStorage } from '../db';
import { config as deploymentConfig } from './config';

// /health is public in cloud mode, so the storage error stays in the server log.
export function healthHandler(c: Context) {
  const storageError = checkStorage();
  if (storageError) {
    console.error(`[health] storage check failed: ${storageError}`);
    return c.json({ ok: false, mode: deploymentConfig.mode, error: 'storage unavailable' }, 503);
  }
  return c.json({ ok: true, mode: deploymentConfig.mode });
}
