import './test-guard';
import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'fs';
import path from 'path';
import { Hono } from 'hono';
import { AUDIO_DIR, BOOKS_DIR, checkStorage } from './db';
import { healthHandler } from './lib/health';

const DATA_DIR = process.env.DATA_DIR!;
const DB_FILE = path.join(DATA_DIR, 'lector.db');
const isRoot = process.getuid?.() === 0;

function restoreModes() {
  for (const dir of [DATA_DIR, BOOKS_DIR, AUDIO_DIR]) {
    if (fs.existsSync(dir)) fs.chmodSync(dir, 0o755);
  }
  if (fs.existsSync(DB_FILE)) fs.chmodSync(DB_FILE, 0o644);
}

const healthApp = new Hono().get('/health', healthHandler);

describe('checkStorage (/health storage probe)', () => {
  afterEach(restoreModes);

  test('reports healthy when the data dir is writable and the DB opens', () => {
    expect(checkStorage()).toBeNull();
  });

  test.skipIf(isRoot)('reports an error when the data dir is not writable', () => {
    fs.chmodSync(DATA_DIR, 0o555);
    expect(checkStorage()).toMatch(/EACCES/);
  });

  test.skipIf(isRoot)('reports an error when the books dir is not writable', () => {
    fs.chmodSync(BOOKS_DIR, 0o555);
    expect(checkStorage()).toMatch(/EACCES/);
  });

  test.skipIf(isRoot)('reports an error when the audio dir is not writable', () => {
    fs.chmodSync(AUDIO_DIR, 0o555);
    expect(checkStorage()).toMatch(/EACCES/);
  });

  test.skipIf(isRoot)('reports an error when the database file is not writable', () => {
    fs.chmodSync(DB_FILE, 0o444);
    expect(checkStorage()).toMatch(/EACCES/);
  });
});

describe('GET /health', () => {
  afterEach(restoreModes);

  test('returns 200 with ok when storage is healthy', async () => {
    const res = await healthApp.request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
  });

  test.skipIf(isRoot)('returns 503 with a generic error and no filesystem path', async () => {
    fs.chmodSync(DATA_DIR, 0o555);
    const res = await healthApp.request('/health');
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toMatchObject({ ok: false, error: 'storage unavailable' });
    expect(JSON.stringify(body)).not.toContain('EACCES');
    expect(JSON.stringify(body)).not.toContain(DATA_DIR);
  });
});
