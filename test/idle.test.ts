import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { loggedIn, ok, refused, type Visitor } from './helpers.ts';
import { statement, toll } from './statement.ts';

const LOAD = { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000' };
const IDLE = { truckId: '1', startedAt: '2026-01-07T18:00' };
async function unloaded(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-12T06:00:00Z') });
  const owner = await loggedIn(t);
  await ok(owner.post('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG' }));
  await ok(owner.post('/api/trips', { ...LOAD, startedAt: '2026-01-05T08:00' }));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: '2026-01-07T18:00' }));
  return owner;
}
const page = async (owner: Visitor) => (await owner.get('/api/trips')).json;
const parked = async (owner: Visitor) => (await page(owner)).trucks[0];

test('a truck that stood still for 3 days is suggested as idle, until it is marked', async t => {
  const owner = await unloaded(t);
  assert.deepEqual([(await parked(owner)).idle, (await parked(owner)).suggest_idle], [null, true]);
  await ok(owner.post('/api/idle', IDLE));
  const now = await parked(owner);
  assert.deepEqual([now.idle.started_at, now.idle.ended_at, now.suggest_idle], ['2026-01-07T12:30:00.000Z', null, false]);
});

test('a truck unloaded two days ago, or on a trip, is not suggested', async t => {
  const owner = await unloaded(t);
  t.mock.timers.setTime(Date.parse('2026-01-09T06:00:00Z'));
  assert.equal((await parked(owner)).suggest_idle, false);
  t.mock.timers.setTime(Date.parse('2026-01-12T06:00:00Z'));
  await ok(owner.post('/api/trips', LOAD));
  assert.equal((await parked(owner)).suggest_idle, false);
});

test('after idle time the next trip begins when the idle time ended, so its tolls stay with the truck', async t => {
  const owner = await unloaded(t);
  await ok(owner.post('/api/idle', IDLE));
  const passed = toll({ at: '10-01-2026 10:00:00', id: '1', amount: 128 });
  await ok(owner.post('/api/statements', { csv: statement(passed) }));
  assert.deepEqual((await owner.get('/api/fastag')).json.toCheck, []); // idle time explains a toll on no trip
  await ok(owner.post('/api/trips', { ...LOAD, from: 'Town B', to: 'Town C' }));
  const { trips } = await page(owner);
  assert.deepEqual([trips[0].started_at, trips[0].tolls], ['2026-01-12T06:00:00.000Z', 0]);
  assert.equal((await parked(owner)).idle, null);
  assert.equal((await ok(owner.get('/api/trucks/1/tolls')))[0].trip_id, null);
  assert.equal((await ok(owner.get('/api/home'))).trucks[0].lines[0].amount, 128_00);
});

test('idle time can end before the next trip', async t => {
  const owner = await unloaded(t);
  const { id } = await ok(owner.post('/api/idle', IDLE));
  await ok(owner.put(`/api/idle/${id}`, { ...IDLE, endedAt: '2026-01-11T09:00' }));
  await ok(owner.post('/api/trips', LOAD));
  assert.equal((await page(owner)).trips[0].started_at, '2026-01-11T03:30:00.000Z');
});

test('idle time marked by mistake is taken out, and the next trip begins at the last unloading', async t => {
  const owner = await unloaded(t), { id } = await ok(owner.post('/api/idle', IDLE));
  await ok(owner.put(`/api/idle/${id}`, { ...IDLE, remove: 'on' }));
  assert.equal((await parked(owner)).idle, null);
  await ok(owner.post('/api/trips', LOAD));
  assert.equal((await page(owner)).trips[0].started_at, '2026-01-07T12:30:00.000Z');
});

test('idle time that cannot be right is refused', async t => {
  const owner = await unloaded(t);
  await refused(owner.post('/api/idle', { ...IDLE, startedAt: '2026-01-06T08:00' }), /still on a trip/);
  const { id } = await ok(owner.post('/api/idle', IDLE));
  await refused(owner.post('/api/idle', IDLE), /already marked/);
  await refused(owner.put(`/api/idle/${id}`, { ...IDLE, endedAt: '2026-01-07T09:00' }), /cannot end before/);
  await ok(owner.post('/api/trips', LOAD));
  await refused(owner.post('/api/idle', IDLE), /on a trip/);
});

test('idle time stays when the unloading before it is corrected', async t => {
  const owner = await unloaded(t);
  await ok(owner.post('/api/idle', IDLE));
  await ok(owner.put('/api/trips/1', { ...LOAD, startedAt: '2026-01-05T08:00', endedAt: '2026-01-07T18:30' }));
  assert.equal((await parked(owner)).idle.started_at, '2026-01-07T13:00:00.000Z');
  await ok(owner.post('/api/trips', LOAD));
  assert.equal((await page(owner)).trips[0].started_at, '2026-01-12T06:00:00.000Z');
});

test('a missed trip entered later keeps the idle time after it, and a trip that covers idle time ends it', async t => {
  const owner = await unloaded(t);
  await ok(owner.post('/api/idle', { ...IDLE, startedAt: '2026-01-09T18:00' }));
  await ok(owner.post('/api/trips', { ...LOAD, startedAt: '2026-01-07T18:00' }));
  assert.equal((await parked(owner)).idle, null);
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: '2026-01-09T18:00' }));
  assert.equal((await parked(owner)).idle.started_at, '2026-01-09T12:30:00.000Z');
  await ok(owner.post('/api/trips', { ...LOAD, startedAt: '2026-01-09T18:00' }));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: '2026-01-11T18:00' }));
  assert.equal((await parked(owner)).idle, null);
});

test('tolls from before a truck\'s first trip are not a loss', async t => {
  const owner = await unloaded(t);
  await ok(owner.post('/api/statements', { csv: statement(toll({ at: '02-01-2026 10:00:00', id: '1', amount: 5000 }), toll({ at: '08-01-2026 10:00:00', id: '2', amount: 128 })) }));
  assert.equal((await ok(owner.get('/api/home'))).trucks[0].lines[0].amount, 128_00);
});
