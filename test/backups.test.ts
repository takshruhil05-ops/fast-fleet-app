import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Backups } from '../lib/backups.ts';
import { makeCopy, restoreCopy } from '../lib/copies.ts';
import { openPlace } from '../lib/db.ts';
import { folderStore, s3Store } from '../lib/stores.ts';
import { busy } from './busy.ts';
import { fakeStorage } from './fake-storage.ts';
import { addTruck, asked, emptyDb, loggedIn, memoryStore, ok, OWNER, refused, startApp, Visitor } from './helpers.ts';

const HOUR = 3_600_000;
test('a restored copy gives the same pages, and new records never reuse an old number', async t => {
  const { box, store } = memoryStore(), owner = await busy(t, { store });
  const sent = await ok(owner.post('/api/driver-money', { driverId: '3', amount: '777', sentOn: '2026-01-20' }));
  await ok(owner.delete(`/api/driver-money/${sent.id}`));
  await ok(owner.post('/api/backups/copy'));
  const copy = box.files.get('daily/2026-02-04.gz')!;
  const db = await openPlace(await emptyDb());
  t.after(() => db.close());
  await restoreCopy(db, copy);
  const again = await startApp(t, { db }), visitor = new Visitor(again.url);
  assert.equal((await owner.get('/api/home')).status, 200);
  await ok(visitor.post('/api/login', OWNER));
  for (const page of ['/api/home?from=2026-01-01&to=2026-01-31', '/api/trips', '/api/expenses', '/api/fuel', '/api/driver-balances', '/api/bin', '/api/cash?from=2026-01-01&to=2026-01-31', '/api/trips/1/history'])
    assert.deepEqual((await visitor.get(page)).json, (await owner.get(page)).json, page);
  const next = await ok(visitor.post('/api/driver-money', { driverId: '3', amount: '778', sentOn: '2026-01-21' }));
  assert.equal(next.id, sent.id + 1);
});

test('a copy is never restored over records', async t => {
  const { box, store } = memoryStore(), owner = await busy(t, { store });
  await ok(owner.post('/api/backups/copy'));
  const { db } = await startApp(t);
  await addTruck(db);
  await assert.rejects(restoreCopy(db, [...box.files.values()][0]!), /already has records/);
  await assert.rejects(restoreCopy(await openPlace(), [...box.files.values()][0]!.subarray(0, 500)), /damaged/);
});

test('loading a backup replaces everything, keeps the login used now, and first saves the records of now', async t => {
  const { box, store } = memoryStore(), old = await busy(t, { store });
  await ok(old.post('/api/backups/copy'));
  const file = box.files.get('daily/2026-02-04.gz')!, pages = ['/api/home?from=2026-01-01&to=2026-01-31', '/api/trips', '/api/expenses', '/api/fuel', '/api/driver-balances', '/api/bin'];
  const second = memoryStore(), { visitor } = await startApp(t, { store: second.store }), owner = visitor(), mine = { username: 'someone', password: 'another made-up pass' };
  await ok(owner.post('/api/setup', mine));

  // Into an app with only a login, as on a new computer: there is nothing to save first.
  assert.equal(await asked(owner.post('/api/backups/load', file), /Backup of 4 Feb .*: 3 trucks, \d+ trips\. Replace/), 'loadOk');
  assert.equal((await owner.get('/api/trips')).json.trucks.length, 0);
  await ok(owner.post('/api/backups/load?loadOk=true', file));
  for (const page of pages) assert.deepEqual((await owner.get(page)).json, (await old.get(page)).json, page);
  assert.equal(second.box.files.size, 0);
  await ok(visitor().post('/api/login', mine));
  await refused(visitor().post('/api/login', OWNER), /wrong/);

  // Over records: they can be loaded back.
  const sent = await ok(owner.post('/api/driver-money', { driverId: '3', amount: '778', sentOn: '2026-01-21' })), changed = (await owner.get('/api/driver-balances')).json;
  await ok(owner.post('/api/backups/load?loadOk=true', file));
  assert.deepEqual((await owner.get('/api/driver-balances')).json, (await old.get('/api/driver-balances')).json);
  const [name, saved] = [...second.box.files][0]!;
  assert.match(name, /^before-load\/2026-02-04-\d{6}\.gz$/);
  await ok(owner.post('/api/backups/load?loadOk=true', saved));
  assert.deepEqual((await owner.get('/api/driver-balances')).json, changed);
  assert.ok((await ok(owner.post('/api/driver-money', { driverId: '3', amount: '779', sentOn: '2026-01-22' }))).id > sent.id);
});

test('a backup that cannot be loaded or saved first changes nothing', async t => {
  const { box, store } = memoryStore(), owner = await busy(t, { store });
  await ok(owner.post('/api/backups/copy'));
  const file = [...box.files.values()][0]!, was = (await owner.get('/api/trips')).json;
  await refused(owner.post('/api/backups/load?loadOk=true', Buffer.from('not a backup')), /damaged/);
  await refused(owner.post('/api/backups/load?loadOk=true', file.subarray(0, file.length - 200)), /damaged/);
  box.broken = true;
  await refused(owner.post('/api/backups/load?loadOk=true', file), /could not be loaded/);
  assert.deepEqual((await owner.get('/api/trips')).json, was);
  assert.equal((await new Visitor(owner.url).post('/api/backups/load?loadOk=true', file)).status, 401);
});

test('the test of a backup restores it apart from the app and compares one month\'s profit', async t => {
  const { box, store } = memoryStore(), owner = await busy(t, { store });
  await refused(owner.post('/api/backups/test'), /no backup/i);
  await ok(owner.post('/api/backups/copy'));
  assert.equal((await owner.get('/api/backups')).json.test_due, true);
  const january = (await owner.get('/api/home?from=2026-01-01&to=2026-01-31')).json.profit;
  assert.notEqual(january, 0);
  await ok(owner.post('/api/backups/test'));
  const { last_test, test_due } = (await owner.get('/api/backups')).json;
  assert.deepEqual([last_test.error, last_test.profit, last_test.profit_from, last_test.profit_to, test_due], [null, january, '2026-01-01', '2026-01-31', false]);
  assert.equal((await owner.get('/api/home?from=2026-01-01&to=2026-01-31')).json.profit, january);

  t.mock.timers.setTime(Date.parse('2026-08-10T06:00:00Z'));
  await ok(owner.post('/api/login', OWNER));
  assert.equal((await owner.get('/api/backups')).json.test_due, true);
  box.files.set('daily/2026-02-04.gz', Buffer.from('not a copy'));
  await refused(owner.post('/api/backups/test'), /damaged/);
  assert.match((await owner.get('/api/backups')).json.last_test.error, /damaged/);
});

test('a copy is made each night, kept for 30 days and 12 months, and a failure is told and tried again', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2025-01-01T06:00:00Z') });
  const { box, store } = memoryStore(), { db } = await startApp(t), backups = new Backups({ db, store });
  const at = (time: string) => t.mock.timers.setTime(Date.parse(time));
  await addTruck(db);
  // Every fifth night at first, to get through a year sooner, and then every night.
  for (let day = 0; day < 430; day += day < 390 ? 5 : 1) { t.mock.timers.setTime(Date.parse('2025-01-01T21:00:00Z') + day * 24 * HOUR); await backups.tick(); }
  const daily = [...box.files.keys()].filter(n => n.startsWith('daily/')).sort(), monthly = [...box.files.keys()].filter(n => n.startsWith('monthly/')).sort();
  assert.deepEqual([daily.length, daily[0], daily.at(-1)], [30, 'daily/2026-02-06.gz', 'daily/2026-03-07.gz']);
  assert.deepEqual([monthly.length, monthly[0], monthly.at(-1)], [12, 'monthly/2025-04.gz', 'monthly/2026-03.gz']);

  assert.equal((await backups.status()).failed, false);
  box.broken = true;
  at('2026-03-07T21:00:00Z');
  await backups.tick();
  const status = await backups.status();
  assert.deepEqual([status.failed, status.error], [true, 'The backup could not be made.']);
  box.broken = false;
  at('2026-03-07T21:30:00Z');
  await backups.tick(); // too soon after a failure
  assert.equal((await backups.status()).failed, true);
  at('2026-03-07T22:05:00Z');
  await backups.tick();
  assert.equal((await backups.status()).failed, false);
  assert.ok(box.files.has('daily/2026-03-08.gz'));
});

test('silence is a failure too, also after a restart, and so is a server without storage', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T06:00:00Z') });
  const { store } = memoryStore(), { db } = await startApp(t), backups = new Backups({ db, store });
  await addTruck(db);
  await backups.tick();
  t.mock.timers.setTime(Date.parse('2026-01-02T06:00:00Z'));
  assert.equal((await new Backups({ db, store }).status()).failed, false);
  t.mock.timers.setTime(Date.parse('2026-01-03T06:00:00Z'));
  assert.equal((await new Backups({ db, store }).status()).failed, true);
  assert.equal((await new Backups({ db }).status()).missing, true);
});

test('a backup that was cut off is told after the restart, and not tried again at once', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T06:00:00Z') });
  const { box, store } = memoryStore(), { db } = await startApp(t);
  await addTruck(db);
  let begun = () => {};
  const reached = new Promise<void>(resolve => { begun = resolve; }), cutOff = new Backups({ db, store: { ...store, put: () => { begun(); return new Promise(() => {}); } } });
  void cutOff.tick();
  await reached;
  assert.equal((await cutOff.status()).failed, false); // still busy
  const again = new Backups({ db, store });
  assert.deepEqual([(await again.status()).failed, (await again.status()).error], [true, 'The backup did not finish.']);
  await again.tick();
  assert.equal(box.files.size, 0);
  t.mock.timers.setTime(Date.parse('2026-01-01T07:01:00Z'));
  await again.tick();
  assert.equal((await again.status()).failed, false);
});

test('an empty database never replaces a backup', async t => {
  const { box, store } = memoryStore(), { db } = await startApp(t), backups = new Backups({ db, store });
  await backups.tick();
  assert.equal(box.files.size, 0);
  assert.equal((await backups.status()).failed, false);
  await assert.rejects(backups.copy(), /no trucks yet/i);
  await assert.rejects(restoreCopy(await openPlace(), await makeCopy(db)), /no records/);
});

test('copies go to a folder or to storage on the internet, and come back the same', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'fast-fleet-')), storage = await fakeStorage(t);
  t.after(() => rm(folder, { recursive: true }));
  for (const store of [folderStore(folder), s3Store(storage.settings)]) {
    assert.deepEqual(await store.list(), []);
    await store.put('daily/2026-01-01.gz', Buffer.from('made up'));
    await store.put('monthly/2026-01.gz', Buffer.from('more'));
    assert.deepEqual((await store.list()).sort(), ['daily/2026-01-01.gz', 'monthly/2026-01.gz']);
    await store.put('before-load/2026-01-01-101500.gz', Buffer.from('x'));
    assert.ok((await store.list()).includes('before-load/2026-01-01-101500.gz'));
    await store.remove('before-load/2026-01-01-101500.gz');
    assert.equal((await store.get('daily/2026-01-01.gz')).toString(), 'made up');
    await store.remove('daily/2026-01-01.gz');
    assert.deepEqual(await store.list(), ['monthly/2026-01.gz']);
  }
  await writeFile(join(folder, 'daily', '.DS_Store'), '');
  assert.deepEqual(await folderStore(folder).list(), ['monthly/2026-01.gz']);
  assert.deepEqual((await readdir(join(folder, 'monthly'))), ['2026-01.gz']);
  storage.refuse = true;
  await assert.rejects(s3Store(storage.settings).put('daily/2026-01-02.gz', Buffer.from('x')), /The backup storage refused/);
  await assert.rejects(s3Store({ ...storage.settings, keySecret: 'wrong' }).list(), /refused/);
});

test('without a login nobody sees or makes a backup', async t => {
  const owner = await loggedIn(t), stranger = new Visitor(owner.url);
  assert.equal((await stranger.get('/api/backups')).status, 401);
  assert.equal((await stranger.post('/api/backups/copy')).status, 401);
});
