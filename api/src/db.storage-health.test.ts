import './test-guard';
import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'fs';
import { checkStorage } from './db';

const DATA_DIR = process.env.DATA_DIR!;

describe('checkStorage (/health storage probe)', () => {
  afterEach(() => {
    fs.chmodSync(DATA_DIR, 0o755);
  });

  test('reports healthy when the data dir is writable and the DB opens', () => {
    expect(checkStorage()).toBeNull();
  });

  test('reports an error when the data dir is not writable', () => {
    if (process.getuid?.() === 0) return;
    fs.chmodSync(DATA_DIR, 0o555);
    expect(checkStorage()).toMatch(/EACCES/);
  });
});
