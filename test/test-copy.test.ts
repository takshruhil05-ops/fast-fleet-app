import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loggedIn, refused, startApp } from './helpers.ts';

const TATA = { host: 'https://tata.invalid', clientId: 'made-up-id', clientSecret: 'made-up' };

test('the test copy says so on every page, also before login, and never asks Tata', async t => {
  const owner = await loggedIn(t, { testCopy: true });
  for (const page of ['/', '/trips', '/settings', '/login']) assert.match((await owner.get(page)).text, /<body class="[^"]*test-copy/, page);
  await refused(owner.post('/api/tata/connect', TATA), /Tata stays off in the test copy/);
});

test('the real app never calls itself a test copy', async t => {
  const visitor = (await startApp(t)).visitor();
  assert.doesNotMatch((await visitor.get('/login')).text, /test-copy/);
});
