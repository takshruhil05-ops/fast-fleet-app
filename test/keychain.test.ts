import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keychain } from '../lib/keychain.ts';

test('this Mac\'s Keychain keeps, replaces and forgets the Tata details', { skip: process.platform !== 'darwin' }, async t => {
  const box = keychain(`Fast Fleet test ${process.pid}`), secrets = { host: 'https://tata.invalid', clientId: 'made-up-id', clientSecret: 'made "up" $ecret' };
  t.after(() => box.forget());
  assert.equal(await box.load(), null);
  await box.save(secrets);
  assert.deepEqual(await box.load(), secrets);
  await box.save({ ...secrets, clientSecret: 'another' });
  assert.equal((await box.load())?.clientSecret, 'another');
  await box.forget();
  assert.equal(await box.load(), null);
});
