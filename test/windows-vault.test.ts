import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { windowsVault } from '../lib/windows-vault.ts';

// Windows' own encryption is used where there is one; elsewhere a stand-in.
const swap = async (_: string, text: string) => [...text].reverse().join(''), crypt = process.platform === 'win32' ? undefined : swap;
const one = { host: 'https://tata.invalid', clientId: 'made-up-id', clientSecret: 'made "up" $ecret' }, two = { ...one, clientId: 'made-up-id-2' };

test('the Windows file keeps, replaces and forgets API keys, and a failed save leaves the old ones', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'vault-')), path = join(folder, 'tata.key'), box = windowsVault(path, crypt);
  t.after(() => rm(folder, { recursive: true }));
  assert.deepEqual(await box.load(), []);
  await box.save([one, two]);
  assert.deepEqual(await box.load(), [one, two]);
  await assert.rejects(windowsVault(path, async () => { throw new Error('made-up trouble'); }).save([one]), /did not keep/);
  assert.deepEqual([await box.load(), await readdir(folder)], [[one, two], ['tata.key']]);
  await assert.rejects(windowsVault(path, async () => { throw new Error('made-up trouble'); }).load(), /Enter them again/);
  await box.save([]);
  assert.deepEqual(await box.load(), []);
});
