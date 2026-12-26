// Check 2 of section 16 of the spec: four kinds of trip, each worked out by hand from its bills. The sums are in the comments.
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { loggedIn, ok, type Visitor } from './helpers.ts';
import { statement, toll, topUp } from './statement.ts';

const LOAD = { truckId: '1', from: 'Town A', to: 'Town B', feeKept: 'on' };
/** One truck with 100 kg in the tank, bought at 90 rupees, that goes 8 km per kg. */
async function fourTrips(t: TestContext) {
  const owner = await loggedIn(t), add = (path: string, body: object) => ok(owner.post(`/api/${path}`, body));
  await add('trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '100', bhatta: '1000' });
  await add('drivers', { name: 'Driver A', truckId: '1' });
  await ok(owner.put('/api/trucks/1/fuel-start', { at: '2026-01-05T08:00', odometer: '1000', full: 'on', price: '90', mileage: '8' }));
  const trip = async (id: number, load: object, startedAt: string, endedAt: string, odometer: string, diary: string, due: string) => {
    await add('trips', { ...LOAD, ...load, startedAt });
    await add('unloading', { truckId: '1', endedAt, odometer });
    await add('expenses', { diary: true, tripId: String(id), amount: diary, spentOn: endedAt.slice(0, 10) });
    await add('receipts', { tripId: String(id), amount: due, receivedBy: 'bank', receivedOn: endedAt.slice(0, 10) });
  };
  await trip(1, { source: 'Raaho', freight: '25000' }, '2026-01-05T08:00', '2026-01-07T18:00', '1400', '1350', '24901');
  await add('refills', { truckId: '1', quantity: '50', pump: '4650', full: 'on', odometer: '1400', filledAt: '2026-01-07T20:00' }); // 50 kg at 90 and 50 kg for 4,650: 91.50 per kg
  await trip(2, { source: 'FR8', freight: '30000' }, '2026-01-08T08:00', '2026-01-11T18:00', '1720', '1000', '28950');
  await add('expenses', { countsIn: 'truck', truckId: '1', what: 'Repair', amount: '4000', paidBy: 'driver', spentOn: '2026-01-09' });
  await trip(3, { source: 'Transporter', freight: '40000' }, '2026-01-30T08:00', '2026-02-02T18:00', '2040', '1500', '40000');
  await add('refills', { truckId: '1', quantity: '60', pump: '5700', odometer: '2040', filledAt: '2026-02-03T10:00' }); // 20 kg at 91.50 and 60 kg for 5,700: 94.125 per kg
  await trip(4, { source: 'FR8', freight: '20000' }, '2026-02-05T08:00', '2026-02-06T18:00', '2200', '900', '19300');
  const pass = (at: string, amount: number) => toll({ at, id: at.replace(/\D/g, ''), amount });
  await add('statements', { csv: statement(topUp('t1', '04-01-2026 09:00:00', 5000), pass('06-01-2026 10:00:00', 1240.5), pass('09-01-2026 10:00:00', 800), pass('31-01-2026 10:00:00', 500), pass('01-02-2026 10:00:00', 700), pass('05-02-2026 20:00:00', 600), topUp('t2', '10-02-2026 09:00:00', 1000)) });
  for (const id of [1, 2, 3, 4]) await add(`trips/${id}/close`, {});
  return owner;
}
const lines = async (owner: Visitor, id: number) => {
  const t = (await ok(owner.get('/api/trips'))).trips.find((x: any) => x.id === id);
  return { stage: t.stage, freight: t.freight / 100, fee: t.fee / 100, fuel: t.fuel_cost / 100, tolls: t.tolls / 100, diary: t.costs / 100, deduction: t.lines.reduce((all: number, l: any) => all + l.amount, 0) / 100, bhatta: t.bhatta / 100, profit: t.profit / 100 };
};
const month = async (owner: Visitor, from: string, to: string) => (await ok(owner.get(`/api/home?from=${from}&to=${to}`))).trucks[0];

test('four trips match the hand calculation, line by line', async t => {
  const owner = await fourTrips(t), same = { stage: 'closed', bhatta: 1000, deduction: 0 };
  // A simple trip: 400 km is 50 kg at 90. 25,000 − 99 − 4,500 − 1,240.50 − 1,350 − 1,000.
  assert.deepEqual(await lines(owner, 1), { ...same, freight: 25000, fee: 99, fuel: 4500, tolls: 1240.5, diary: 1350, profit: 16810.5 });
  // With a repair on the way: 320 km is 40 kg at 91.50. 30,000 − 1,050 − 3,660 − 800 − 1,000 − 1,000. The repair is not in it.
  assert.deepEqual(await lines(owner, 2), { ...same, freight: 30000, fee: 1050, fuel: 3660, tolls: 800, diary: 1000, profit: 22490 });
  // Over the end of January, with a toll on each side: 40,000 − 3,660 − 1,200 − 1,500 − 1,000.
  assert.deepEqual(await lines(owner, 3), { ...same, freight: 40000, fee: 0, fuel: 3660, tolls: 1200, diary: 1500, profit: 32640 });
  // 160 km is 20 kg at 94.125. 20,000 − 700 − 1,882.50 − 600 − 900 − 1,000.
  assert.deepEqual(await lines(owner, 4), { ...same, freight: 20000, fee: 700, fuel: 1882.5, tolls: 600, diary: 900, profit: 14917.5 });

  // Changed after closing: 1,000 less, and the old figure is kept.
  const line = { tripId: '4', kind: 'deduction', amount: '1000', reason: 'Shortage' };
  await ok(owner.post('/api/lines', line));
  assert.deepEqual(await lines(owner, 4), { ...same, freight: 20000, fee: 700, fuel: 1882.5, tolls: 600, diary: 900, deduction: 1000, profit: 13917.5 });
  const [latest] = await ok(owner.get('/api/trips/4/history'));
  assert.deepEqual([latest.old_values.profit, latest.new_values.profit], [14917_50, 13917_50]);

  const january = await month(owner, '2026-01-01', '2026-01-31'), february = await month(owner, '2026-02-01', '2026-02-28');
  assert.deepEqual([january.trip_profit, january.profit], [39300_50, 35300_50]); // trips 1 and 2, then less the repair of 4,000
  assert.deepEqual([february.trip_profit, february.profit], [46557_50, 46557_50]); // trips 3 and 4
});

test('over the four trips, the fuel balances in kg and in rupees', async t => {
  const owner = await fourTrips(t), b = (await ok(owner.get('/api/fuel'))).trucks[0].balance;
  // 100 + 110 = 150 + 60 kg, and 9,000 + 10,350 = 13,702.50 + 5,647.50 rupees.
  assert.deepEqual([b.start, b.bought, b.trips, b.outside, b.left], [[100_000, 9000_00], [110_000, 10350_00], [150_000, 13702_50], [0, 0], [60_000, 5647_50]].map(([quantity, value]) => ({ quantity, value })));
});
