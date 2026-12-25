import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closedExample, DIARY, DRIVEN, EDIT, example, LOAD, trip } from './example.ts';
import { listed, ok, refused, type Visitor } from './helpers.ts';

const onlyOne = async (sent: Parameters<typeof listed>[0]) => { const trips = await listed(sent); assert.equal(trips.length, 1); return trips[0]!; };
const latest = async (owner: Visitor, id = 1) => (await owner.get(`/api/trips/${id}/history`)).json[0];

test('changing a closed trip needs a reason; it stays closed and the old profit is kept with the reason', async t => {
  const owner = await closedExample(t);
  assert.deepEqual(await listed(owner.put('/api/trips/1', { ...EDIT, bhatta: '1600' })), [['Town A to Town B', 17460_00, 17360_00]]);
  assert.equal((await trip(owner)).profit, 17460_00);

  await ok(owner.put('/api/trips/1', { ...EDIT, bhatta: '1600', reason: 'Paid more' }));
  const now = await trip(owner), change = await latest(owner);
  assert.deepEqual([now.stage, now.profit, change.old_values.profit], ['closed', 17360_00, 17460_00]);
  assert.match(change.reason, /Paid more/);
});

test('an expense or money entered on a closed trip lists the trip and asks why, and saving a form without a change asks nothing', async t => {
  const owner = await closedExample(t), parking = { countsIn: 'trip', tripId: '1', what: 'Parking', amount: '300', paidBy: 'business' };
  assert.deepEqual(await listed(owner.post('/api/expenses', parking)), [['Town A to Town B', 17460_00, 17160_00]]);
  assert.deepEqual(await listed(owner.post('/api/expenses', { ...parking, closedOk: true })), [['Town A to Town B', 17460_00, 17160_00]]); // still no reason
  await ok(owner.post('/api/expenses', { ...parking, closedOk: true, closedReason: 'Slip came late' }));
  assert.match((await latest(owner)).reason, /An expense was added.*Slip came late/);
  await listed(owner.put('/api/receipts/2', { tripId: '1', amount: '11000', receivedBy: 'bank', receivedOn: '2026-01-09', rest: 'coming' }));
  await ok(owner.put('/api/trips/1', EDIT));
  await ok(owner.put('/api/expenses/1', DIARY));
  await ok(owner.post('/api/expenses', { countsIn: 'truck', truckId: '1', what: 'Repair', amount: '4000', paidBy: 'driver', spentOn: '2026-01-06' }));
  assert.equal((await trip(owner)).profit, 17160_00);
});

test('the words on a saved deduction are not taken as the reason for changing it', async t => {
  const owner = await closedExample(t), line = { tripId: '1', kind: 'deduction', amount: '1000', reason: 'Shortage' };
  await ok(owner.post('/api/lines', line));
  assert.deepEqual(await listed(owner.put('/api/lines/1', { ...line, amount: '500' })), [['Town A to Town B', 16460_00, 16960_00]]);
  await ok(owner.put('/api/lines/1', { ...line, amount: '500', closedOk: true, closedReason: 'Half came back' }));
  assert.equal((await trip(owner)).profit, 16960_00);
});

test('a late refill lists the closed trips it changes, and one filled after them does not ask', async t => {
  const owner = await closedExample(t);
  const late = { truckId: '1', quantity: '40', pump: '4000', odometer: '1320', filledAt: '2026-01-06T12:00', priceOk: true };
  const [route, was, now] = await onlyOne(owner.post('/api/refills', late));
  assert.deepEqual([route, was], ['Town A to Town B', 17460_00]);
  assert.ok(now! < was);
  assert.deepEqual((await owner.get('/api/fuel')).json.refills, []);
  await ok(owner.post('/api/refills', { ...late, closedOk: true, closedReason: 'Bill came late' }));
  assert.equal((await trip(owner)).profit, now);
  await ok(owner.post('/api/refills', { truckId: '1', quantity: '45', pump: '4173.75', full: 'on', odometer: '1640', filledAt: '2026-01-07T19:00' }));
  assert.equal((await trip(owner)).estimated, false);
  assert.equal((await trip(owner)).stage, 'closed');
});

test('a forgotten trip is added between two others, already unloaded, and changes the later one', async t => {
  const owner = await example(t), trips = async () => (await owner.get('/api/trips')).json.trips;
  await ok(owner.post('/api/unloading', { truckId: '1', ...DRIVEN, bhatta: '1500' }));
  await ok(owner.post('/api/trips', { ...LOAD, from: 'Town D', to: 'Town E', startedAt: '2026-01-12T08:00' }));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: '2026-01-13T20:00', odometer: '2040' }));
  await ok(owner.post('/api/trips', { ...LOAD, from: 'Town E', to: 'Town F', startedAt: '2026-01-13T20:00' })); // running now
  assert.equal((await trip(owner, 2)).fuel_km, 400);

  const forgotten = { ...LOAD, from: 'Town B', to: 'Town D', startedAt: '2026-01-08T09:00', endedAt: '2026-01-10T18:00', odometer: '1840', bhatta: '900' };
  await refused(owner.post('/api/trips', { ...forgotten, endedAt: '2026-01-12T09:00' }), /overlap with Town D to Town E/);
  await refused(owner.post('/api/trips', { ...forgotten, startedAt: '2026-01-07T09:00' }), /overlap with Town A to Town B/);
  await refused(owner.post('/api/trips', { ...forgotten, endedAt: '2026-01-08T08:00' }), /cannot end before/);
  const { id } = await ok(owner.post('/api/trips', forgotten));
  assert.deepEqual((await trips()).map((x: any) => [x.from_place, x.stage]), [['Town E', 'running'], ['Town D', 'delivered'], ['Town B', 'delivered'], ['Town A', 'delivered']]);
  const added = await trip(owner, id);
  assert.deepEqual([added.fuel_km, added.bhatta, (await trip(owner, 2)).fuel_km], [200, 900_00, 200]);
});

test('a forgotten trip begins where the trip before it ended when no time is typed', async t => {
  const owner = await example(t), { startedAt: _, ...load } = LOAD;
  await ok(owner.post('/api/unloading', { truckId: '1', ...DRIVEN }));
  await ok(owner.post('/api/trips', { ...LOAD, startedAt: '2026-01-12T08:00' }));
  const { id } = await ok(owner.post('/api/trips', { ...load, endedAt: '2026-01-10T18:00' }));
  assert.equal((await trip(owner, id)).started_at, '2026-01-07T13:00:00.000Z');
  await refused(owner.post('/api/trips', { ...load, endedAt: '2026-01-04T18:00' }), /date and time the trip began/);
});

test('a forgotten trip before a closed one lists it first, and cannot leave it without its fuel', async t => {
  const owner = await closedExample(t);
  await ok(owner.put('/api/trucks/1/fuel-start', { at: '2026-01-01T08:00', odometer: '800', full: 'on', price: '92.75', mileage: '8', odometerOk: true, closedOk: true, closedReason: 'Began earlier' }));
  const before = { ...LOAD, from: 'Town C', to: 'Town A', startedAt: '2026-01-02T08:00', endedAt: '2026-01-04T18:00' };
  await refused(owner.post('/api/trips', before), /Enter the odometer.*Town A to Town B/);
  const [route, was, now] = await onlyOne(owner.post('/api/trips', { ...before, odometer: '1000' }));
  assert.deepEqual([route, now], ['Town A to Town B', 17460_00]);
  assert.ok(was < now!);
  await ok(owner.post('/api/trips', { ...before, odometer: '1000', closedOk: true, closedReason: 'Forgot this trip' }));
  assert.equal((await trip(owner)).profit, 17460_00);
});

test('a forgotten trip inside idle time leaves the idle time around it', async t => {
  const owner = await example(t);
  await ok(owner.post('/api/unloading', { truckId: '1', ...DRIVEN }));
  await ok(owner.post('/api/idle', { truckId: '1', startedAt: '2026-01-07T19:00' }));
  await ok(owner.post('/api/trips', { ...LOAD, startedAt: '2026-01-09T08:00', endedAt: '2026-01-10T18:00', odometer: '1800' }));
  const [{ idle }] = (await owner.get('/api/trips')).json.trucks;
  assert.deepEqual([idle.started_at, idle.ended_at], ['2026-01-10T12:30:00.000Z', null]);
});

test('a typed reason does not skip the list when the entry is not the closed trip\'s own', async t => {
  const owner = await closedExample(t), parking = { countsIn: 'trip', what: 'Parking', amount: '300', paidBy: 'business' };
  await ok(owner.post('/api/trips', { ...LOAD, from: 'Town B', to: 'Town C', startedAt: '2026-01-12T08:00' }));
  const { id } = await ok(owner.post('/api/expenses', { ...parking, tripId: '2' }));
  assert.deepEqual(await listed(owner.put(`/api/expenses/${id}`, { ...parking, tripId: '1', reason: 'Wrong trip' })), [['Town A to Town B', 17460_00, 17160_00]]);
});

test('a forgotten trip begins after idle time that ended, and asks when idle time leaves the start unknown', async t => {
  const owner = await example(t), { startedAt: _, ...load } = LOAD, idle = { truckId: '1', startedAt: '2026-01-08T08:00' };
  await ok(owner.post('/api/unloading', { truckId: '1', ...DRIVEN }));
  const { id: idleId } = await ok(owner.post('/api/idle', idle));
  await refused(owner.post('/api/trips', { ...load, endedAt: '2026-01-14T18:00' }), /date and time the trip began/);
  await ok(owner.put(`/api/idle/${idleId}`, { ...idle, endedAt: '2026-01-12T08:00' }));
  const { id } = await ok(owner.post('/api/trips', { ...load, endedAt: '2026-01-14T18:00' }));
  assert.equal((await trip(owner, id)).started_at, '2026-01-12T02:30:00.000Z');
});
