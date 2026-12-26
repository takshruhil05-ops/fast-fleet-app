import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import net, { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('the server closes the records and stops when the Mac app is gone', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'window-')), spare = net.createServer().listen(0, '127.0.0.1');
  await once(spare, 'listening');
  const { port } = spare.address() as AddressInfo;
  spare.close();
  const { DATABASE_URL: _, ...env } = process.env;
  const server = spawn(process.execPath, [fileURLToPath(new URL('../server.ts', import.meta.url))], {
    env: { ...env, PORT: String(port), FAST_FLEET_DATA: join(folder, 'db'), FAST_FLEET_TEST_COPY: '1', FAST_FLEET_WINDOW: '1' }, stdio: ['pipe', 'pipe', 'inherit'] });
  t.after(async () => { server.kill('SIGKILL'); await rm(folder, { recursive: true }); });
  const [said] = await once(server.stdout, 'data');
  assert.match(String(said), /Fast Fleet is running/);
  server.stdin.end();
  assert.deepEqual(await once(server, 'exit'), [0, null]);
});
