import './test-guard';
import { describe, test, expect } from 'bun:test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { checkStorage } from './db';

describe('storage probe for the health check (#607)', () => {
  test('passes when the data folder accepts writes', () => {
    expect(checkStorage()).toEqual({ ok: true });
  });

  // Root ignores file modes, so this case needs an ordinary user.
  test.skipIf(process.getuid?.() === 0)(
    'fails with EACCES when the data folder belongs to a different user',
    () => {
      // The shape of #606: the folder exists, but the API cannot create
      // books/ or the database in it. DATA_DIR is read when db.ts loads, so
      // the probe runs in a separate process.
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lector-readonly-'));
      fs.chmodSync(dir, 0o555);
      try {
        const script = `const { checkStorage } = await import(${JSON.stringify(
          path.join(import.meta.dir, 'db.ts'),
        )}); console.log(JSON.stringify(checkStorage()));`;
        const result = Bun.spawnSync([process.execPath, '-e', script], {
          env: { ...process.env, DATA_DIR: dir },
        });
        expect(JSON.parse(result.stdout.toString().trim())).toEqual({
          ok: false,
          error: 'EACCES',
        });
      } finally {
        fs.chmodSync(dir, 0o755);
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
