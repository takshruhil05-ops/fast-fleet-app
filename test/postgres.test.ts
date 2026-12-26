// The connection to a real PostgreSQL server, such as the hosted app has. Runs only with TEST_DATABASE_URL; see README.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, openPlace } from '../lib/db.ts';
import { connect } from '../lib/postgres.ts';
import { Backups } from '../lib/backups.ts';
import { emptyDb, memoryStore } from './helpers.ts';

const skip = !process.env.TEST_DATABASE_URL;

test('a change that fails leaves nothing behind, and others wait for it', { skip }, async t => {
  const db = await openPlace(await emptyDb());
  t.after(() => db.close());
  await db.exec('CREATE TABLE made_up (n integer)');
  const failing = db.transaction(async tx => { await tx.query('INSERT INTO made_up VALUES (1)'); await new Promise(resolve => setTimeout(resolve, 50)); throw new Error('stop'); });
  const count = db.query<{ n: number }>('SELECT count(*) AS n FROM made_up');
  await assert.rejects(failing, /stop/);
  assert.equal((await count).rows[0]!.n, 0);
});

test('only one copy of the app has the database: a command is refused, and a new version waits for the old one', { skip }, async () => {
  const place = await emptyDb(), first = await openDb(place);
  await assert.rejects(openPlace(place, { refuseIfOpen: true }), /Stop it first/);
  let opened = false;
  const second = openDb(place).then(db => { opened = true; return db; });
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(opened, false);
  await first.close();
  await (await second).close();
});

test('a lost connection is opened again', { skip }, async t => {
  const db = await openPlace(await emptyDb());
  t.after(() => db.close());
  await assert.rejects(db.query('SELECT pg_terminate_backend(pg_backend_pid())'));
  assert.equal((await db.query<{ n: number }>('SELECT 1 AS n')).rows[0]!.n, 1);
});

test('a server that stops answering holds nobody up for long', { skip }, async t => {
  const db = await connect((await emptyDb()).url!, { answerWithin: 200 });
  t.after(() => db.close());
  const stuck = db.transaction(tx => tx.query('SELECT pg_sleep(3)')), next = db.query<{ n: number }>('SELECT 1 AS n');
  await assert.rejects(stuck, /timeout/);
  assert.equal((await next).rows[0]!.n, 1);
});

test('a backup is tested in a database of its own, which is gone afterwards', { skip }, async t => {
  const place = await emptyDb(), db = await openDb(place), { box: { files }, store } = memoryStore();
  t.after(() => db.close());
  const backups = new Backups({ db, place, store });
  const others = async () => (await db.query<{ name: string }>("SELECT datname::text AS name FROM pg_database WHERE datname LIKE current_database() || '_%'")).rows;
  await db.exec("INSERT INTO truck (name, registration, fuel) VALUES ('Truck 1', 'HR00T0001', 'CNG')");
  await backups.copy();
  await backups.test();
  assert.deepEqual([(await backups.status()).last_test?.error, await others()], [null, []]);
  files.set([...files.keys()][0]!, Buffer.from('not a backup'));
  await assert.rejects(backups.test(), /damaged/);
  assert.deepEqual([(await db.query('SELECT name FROM truck')).rows, await others()], [[{ name: 'Truck 1' }], []]);
});
