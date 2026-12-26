import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OWNER, loggedIn, startApp } from './helpers.ts';

const PAGES = ['/', '/trips', '/fuel', '/expenses', '/settings'];

test('without a login, pages lead to the login page and nothing else is given out', async t => {
  const visitor = (await startApp(t)).visitor();
  for (const page of PAGES) {
    const res = await visitor.get(page);
    assert.equal(res.status, 302, page);
    assert.equal(res.headers.get('location'), '/login', page);
  }
  for (const path of ['/photos/any.jpg', '/api/settings', '/app.js', '/no-such-page']) assert.equal((await visitor.get(path)).status, 401, path);
  assert.equal((await visitor.post('/api/trucks', {})).status, 401);
  assert.equal((await visitor.get('/login')).status, 200);
});

test('the first person creates the owner login, and nobody can create another', async t => {
  const app = await startApp(t), owner = app.visitor(), stranger = app.visitor();
  assert.deepEqual((await owner.get('/api/login')).json, { setup: true });
  assert.equal((await owner.post('/api/setup', OWNER)).status, 200);
  for (const page of PAGES) assert.equal((await owner.get(page)).status, 200, page);

  assert.deepEqual((await stranger.get('/api/login')).json, { setup: false });
  assert.equal((await stranger.post('/api/setup', { username: 'other', password: 'another pass' })).status, 400);
  assert.equal((await stranger.get('/')).status, 302);
});

test('a login cannot be created where that is switched off', async t => {
  const visitor = (await startApp(t, { allowSetup: false })).visitor();
  assert.deepEqual((await visitor.get('/api/login')).json, { setup: false });
  assert.equal((await visitor.post('/api/setup', OWNER)).status, 400);
});

test('a short password is refused', async t => {
  const visitor = (await startApp(t)).visitor();
  const res = await visitor.post('/api/setup', { username: 'owner', password: 'short' });
  assert.equal(res.status, 400);
  assert.match(res.json.error, /8 or more/);
});

test('logging in needs the right name and password', async t => {
  const app = await startApp(t);
  await app.visitor().post('/api/setup', OWNER);
  const visitor = app.visitor();
  const wrong = await visitor.post('/api/login', { ...OWNER, password: 'wrong password' });
  assert.equal(wrong.status, 400);
  const unknown = await visitor.post('/api/login', { ...OWNER, username: 'nobody' });
  assert.equal(unknown.json.error, wrong.json.error);
  assert.equal((await visitor.get('/')).status, 302);

  const right = await visitor.post('/api/login', { ...OWNER, username: ' Owner ' });
  assert.equal(right.status, 200);
  assert.match(right.headers.get('set-cookie')!, /HttpOnly/);
  assert.match(right.headers.get('set-cookie')!, /SameSite=Strict/);
  assert.equal((await visitor.get('/')).status, 200);
});

test('guessing is stopped after ten wrong passwords, even if the next one is right', async t => {
  const app = await startApp(t);
  await app.visitor().post('/api/setup', OWNER);
  const visitor = app.visitor();
  for (let i = 0; i < 10; i++) await visitor.post('/api/login', { ...OWNER, password: `wrong guess ${i}` });
  const res = await visitor.post('/api/login', OWNER);
  assert.equal(res.status, 400);
  assert.match(res.json.error, /15 minutes/);
});

test('signing out ends the login itself, not only the cookie', async t => {
  const owner = await loggedIn(t), old = owner.cookie;
  assert.equal((await owner.post('/api/logout')).status, 200);
  assert.equal((await owner.get('/')).status, 302);
  owner.cookie = old;
  assert.equal((await owner.get('/')).status, 302);
  assert.equal((await owner.get('/api/settings')).status, 401);
});

test('another website cannot make changes through the owner\'s browser', async t => {
  const owner = await loggedIn(t);
  assert.equal((await owner.send('POST', '/api/logout', {}, { 'x-fast-fleet': '' })).status, 403);
  assert.equal((await owner.get('/')).status, 200);
});

test('on the server, the login only travels encrypted, and one guesser does not lock out the owner', async t => {
  const app = await startApp(t, { hosted: true }), owner = app.visitor();
  const made = await owner.post('/api/setup', OWNER);
  assert.match(made.headers.get('set-cookie')!, /; Secure/);
  assert.match(made.headers.get('strict-transport-security')!, /max-age=\d{8}/);
  // Everyone reaches the app through the same machine, which says who is asking.
  const guess = (address: string, password: string) => app.visitor().send('POST', '/api/login', { ...OWNER, password }, { 'do-connecting-ip': address });
  for (let i = 0; i < 10; i++) await guess('192.0.2.1', 'wrong');
  assert.match((await guess('192.0.2.1', OWNER.password)).json.error, /Too many/);
  for (let i = 0; i < 10; i++) await guess(`2001:db8:0:1::${i}`, 'wrong'); // one home has very many of these
  assert.match((await guess('2001:db8:0:1::99', OWNER.password)).json.error, /Too many/);
  assert.equal((await guess('192.0.2.2', OWNER.password)).status, 200);
});
