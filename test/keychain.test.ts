import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { keychain } from '../lib/keychain.ts';

test('this Mac\'s Keychain keeps, replaces and forgets several API keys', { skip: process.platform !== 'darwin' }, async t => {
  const box = keychain(`Fast Fleet test ${process.pid}`), one = { host: 'https://tata.invalid', clientId: 'made-up-id', clientSecret: 'made "up" $ecret' }, two = { ...one, clientId: 'made-up-id-2' };
  t.after(() => box.save([]));
  assert.deepEqual(await box.load(), []);
  await box.save([one, two]);
  assert.deepEqual(await box.load(), [one, two]);
  await box.save([{ ...one, clientSecret: 'another' }]);
  assert.deepEqual((await box.load()).map(s => s.clientSecret), ['another']);
  await box.save([]);
  assert.deepEqual(await box.load(), []);
});

test('a single key saved by an earlier version is still read', { skip: process.platform !== 'darwin' }, async t => {
  const service = `Fast Fleet old test ${process.pid}`, box = keychain(service), one = { host: 'https://tata.invalid', clientId: 'made-up-id', clientSecret: 'made-up' };
  t.after(() => box.save([]));
  execFileSync('/usr/bin/security', ['add-generic-password', '-s', service, '-a', 'tata', '-w', Buffer.from(JSON.stringify(one)).toString('base64')]);
  assert.deepEqual(await box.load(), [one]);
});

test('ten keys fit in the Keychain', { skip: process.platform !== 'darwin' }, async t => {
  const box = keychain(`Fast Fleet full test ${process.pid}`), ten = Array.from({ length: 10 }, (_, i) => ({ host: 'https://made-up-gateway.tata.invalid', clientId: `made-up-client-id-of-usual-length-${i}`, clientSecret: 'made-up-secret-as-long-as-usual!' }));
  t.after(() => box.save([]));
  await box.save(ten);
  assert.deepEqual(await box.load(), ten);
});
