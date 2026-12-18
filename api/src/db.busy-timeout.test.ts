import './test-guard';
import { describe, test, expect } from 'bun:test';
import { db } from './db';

describe('database connection', () => {
  // Litestream locks the file for a checkpoint. Without a timeout, a write
  // that meets the lock fails at once with SQLITE_BUSY.
  test('waits for a lock before it fails', () => {
    const row = db.prepare('PRAGMA busy_timeout').get() as { timeout: number };
    expect(row.timeout).toBe(5000);
  });
});
