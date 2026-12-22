import { afterEach, expect, test } from 'bun:test';
import fs from 'fs';
import os from 'os';
import path from 'path';

let api: ReturnType<typeof Bun.spawn> | undefined;
let tmp: string | undefined;

afterEach(async () => {
  api?.kill();
  await api?.exited;
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

test('the API starts with a data folder that it cannot use, and /health answers 503', async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lector-startup-'));
  // A file in place of the folder also fails for root, unlike a permission bit.
  const dataDir = path.join(tmp, 'data');
  fs.writeFileSync(dataDir, '');
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = probe.port;
  await probe.stop(true);

  api = Bun.spawn([process.execPath, 'src/index.ts'], {
    cwd: path.join(import.meta.dir, '..'),
    env: { ...process.env, DATA_DIR: dataDir, PORT: String(port), NODE_ENV: 'production' },
    stdout: 'ignore',
    stderr: 'ignore',
  });

  let status = 0;
  while (status === 0 && api.exitCode === null) {
    status = await fetch(`http://localhost:${port}/health`).then(
      (res) => res.status,
      () => 0,
    );
    if (status === 0) await Bun.sleep(100);
  }
  expect(api.exitCode).toBeNull();
  expect(status).toBe(503);
}, 20_000);
