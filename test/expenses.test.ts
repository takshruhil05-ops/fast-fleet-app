import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { asked, loggedIn, ok, refused, type Visitor } from './helpers.ts';

const LOAD = { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000', feeKept: 'on', startedAt: '2026-01-05T08:00' };

/** Truck 1 ran one trip from 5 to 7 January and is on another since. Truck 2 has no trip and no driver. */
async function fleet(t: TestContext) {
  const owner = await loggedIn(t);
  await ok(owner.post('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG' }));
  await ok(owner.post('/api/trucks', { name: 'Truck 2', registration: 'HR00T0002', fuel: 'Diesel' }));
  await ok(owner.post('/api/drivers', { name: 'Driver A', truckId: '1' }));
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: '2026-01-07T18:30' }));
  await ok(owner.post('/api/trips', { ...LOAD, from: 'Town B', to: 'Town C', startedAt: '2026-01-08T08:00' }));
  return owner;
}
const expenses = async (owner: Visitor) => (await owner.get('/api/expenses')).json.expenses;
const trip = async (owner: Visitor, id: number) => (await owner.get('/api/trips')).json.trips.find((x: any) => x.id === id);
const REPAIR = { countsIn: 'truck', truckId: '1', what: 'Clutch repair', amount: '18500', paidBy: 'business', spentOn: '2026-01-06' };
const PARKING = { countsIn: 'trip', tripId: '1', what: 'Parking', amount: '100', paidBy: 'driver', spentOn: '2026-01-06' };
const DIARY = { diary: true, tripId: '1', amount: '1710' };

test('a repair during a trip links to the trip but reduces only truck profit', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/expenses', REPAIR));
  await ok(owner.post('/api/expenses', PARKING));
  const [parking, repair] = await expenses(owner);
  assert.deepEqual([repair.trip_id, repair.truck_id, repair.counts_in], [1, 1, 'truck']);
  assert.deepEqual([parking.trip_id, parking.counts_in, parking.payments[0].driver_id], [1, 'trip', 1]);
  assert.equal((await trip(owner, 1)).costs, 100_00);
  // With another date, the repair falls in the other trip.
  await ok(owner.put('/api/expenses/1', { ...REPAIR, spentOn: '2026-01-09' }));
  assert.equal((await expenses(owner)).find((e: any) => e.id === 1).trip_id, 2);
});

test('an other expense belongs to no truck and no trip', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/expenses', { countsIn: 'other', what: 'Office stationery', amount: '900', paidBy: 'business', spentOn: '2026-01-06', truckId: '1', tripId: '1' }));
  const [saved] = await expenses(owner);
  assert.deepEqual([saved.truck_id, saved.trip_id, saved.counts_in], [null, null, 'other']);
  assert.equal((await trip(owner, 1)).costs, 0);
});

test('an expense can move to another trip or another group', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/expenses', PARKING));
  await ok(owner.put('/api/expenses/1', { ...PARKING, tripId: '2' }));
  assert.deepEqual([(await trip(owner, 1)).costs, (await trip(owner, 2)).costs], [0, 100_00]);
  await ok(owner.put('/api/expenses/1', { ...PARKING, countsIn: 'truck', truckId: '2', paidBy: 'business' }));
  const [saved] = await expenses(owner);
  assert.deepEqual([saved.truck_id, saved.trip_id, saved.counts_in], [2, null, 'truck']);
});

test('a diary is one total, paid by the trip\'s driver, on the day the trip ended', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/expenses', DIARY));
  const [saved] = await expenses(owner);
  assert.deepEqual([saved.diary, saved.counts_in, saved.trip_id, saved.amount, saved.spent_on, saved.left], [true, 'trip', 1, 1710_00, '2026-01-07', 0]);
  assert.deepEqual(saved.payments.map((p: any) => [p.paid_by, p.driver_id, p.amount]), [['driver', 1, 1710_00]]);
  assert.equal((await trip(owner, 1)).costs, 1710_00);
  await ok(owner.put('/api/expenses/1', { ...DIARY, amount: '1716' }));
  const [changed] = await expenses(owner);
  assert.deepEqual([changed.diary, changed.amount, changed.payments[0].amount], [true, 1716_00, 1716_00]);
  await refused(owner.post('/api/expenses', { ...DIARY, tripId: '' }), /trip/);
  await refused(owner.post('/api/expenses', { ...DIARY, tripId: '2', amount: '' }), /total/);
});

test('a second diary total for a trip is asked about', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/expenses', DIARY));
  const more = { ...DIARY, amount: '400' };
  await ok(owner.post('/api/expenses', { ...more, [await asked(owner.post('/api/expenses', more), /₹1,710.*this trip.*same one/)]: true }));
  await ok(owner.post('/api/expenses', { ...DIARY, tripId: '2' }));
  assert.equal((await trip(owner, 1)).costs, 2110_00);
});

test('a part-paid bill counts once in full, and payments cannot exceed what is left', async t => {
  const owner = await fleet(t), bill = { ...REPAIR, part: 'on' };
  await refused(owner.post('/api/expenses', { ...bill, paidNow: '18500' }), /less than the full amount/);
  await refused(owner.post('/api/expenses', { ...bill, paidNow: '' }), /paid now/);
  await ok(owner.post('/api/expenses', { ...bill, paidNow: '8500' }));
  const one = async () => { const all = await expenses(owner); assert.equal(all.length, 1); return all[0]; };
  assert.deepEqual([(await one()).amount, (await one()).left], [18500_00, 10000_00]);

  const rest = { expenseId: '1', amount: '10000', paidBy: 'business', paidOn: '2026-01-20' };
  await refused(owner.post('/api/payments', { ...rest, amount: '10000.01' }), /Only ₹10,000 is left/);
  await ok(owner.post('/api/payments', { ...rest, amount: '4000' }));
  await refused(owner.post('/api/payments', { ...rest, amount: '6001' }), /Only ₹6,000 is left/);
  await ok(owner.post('/api/payments', { ...rest, amount: '6000', paidBy: 'driver' }));
  assert.deepEqual([(await one()).amount, (await one()).left, (await one()).payments.length], [18500_00, 0, 3]);
  await refused(owner.post('/api/payments', { ...rest, amount: '1' }), /Nothing is left/);

  // A saved payment can be corrected, still within the bill, and the bill cannot drop below what was paid.
  await refused(owner.put('/api/payments/2', { ...rest, amount: '4001' }), /Only ₹4,000/);
  await ok(owner.put('/api/payments/2', { ...rest, amount: '3000' }));
  assert.equal((await one()).left, 1000_00);
  await refused(owner.put('/api/expenses/1', { ...bill, amount: '17000' }), /₹17,500 is already paid/);
  await ok(owner.put('/api/expenses/1', { ...bill, amount: '17500' }));
  assert.equal((await one()).left, 0);
});

test('a bill can be saved with nothing paid yet', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/expenses', { ...REPAIR, paidBy: undefined, part: 'on', paidNow: '0' }));
  const [saved] = await expenses(owner);
  assert.deepEqual([saved.left, saved.payments], [18500_00, []]);
});

test('who paid must be said, and "unknown" is allowed', async t => {
  const owner = await fleet(t);
  await refused(owner.post('/api/expenses', { ...REPAIR, paidBy: undefined }), /who paid/);
  await refused(owner.post('/api/expenses', { ...REPAIR, truckId: '2', paidBy: 'driver' }), /which driver/);
  await ok(owner.post('/api/expenses', { ...REPAIR, paidBy: 'unknown' }));
  const paid = async () => (await expenses(owner))[0].payments.map((p: any) => [p.paid_by, p.driver_id]);
  assert.deepEqual(await paid(), [['unknown', null]]);
  await ok(owner.put('/api/expenses/1', { ...REPAIR, paidBy: 'driver' }));
  assert.deepEqual(await paid(), [['driver', 1]]);
});

test('an expense like a saved one is asked about, and changes keep the old values', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/expenses', REPAIR));
  const again = { ...REPAIR, spentOn: '2026-01-07' };
  await ok(owner.post('/api/expenses', { ...again, [await asked(owner.post('/api/expenses', again), /Clutch repair.*₹18,500.*same one/)]: true }));
  await ok(owner.post('/api/expenses', { ...REPAIR, spentOn: '2026-01-20' }));
  await ok(owner.put('/api/expenses/1', { ...REPAIR, amount: '18000', reason: 'Typed wrongly' }));
  const [change] = (await owner.get('/api/expenses/1/history')).json;
  assert.deepEqual([change.old_values, change.reason], [{ amount: 18500_00 }, 'Typed wrongly']);
  const saved = (await expenses(owner)).find((e: any) => e.id === 1);
  assert.deepEqual([saved.left, saved.payments[0].amount], [0, 18000_00]);
});

test('a wrong expense is refused with a plain reason, and nothing is saved', async t => {
  const owner = await fleet(t);
  for (const [entry, change, message] of [
    [REPAIR, { countsIn: '' }, /trip expense, a truck expense or other/], [REPAIR, { truckId: '' }, /truck/], [REPAIR, { truckId: '99' }, /truck was not found/], [REPAIR, { what: ' ' }, /what it was for/],
    [REPAIR, { amount: '0' }, /amount/], [REPAIR, { amount: '' }, /amount/], [REPAIR, { spentOn: '2099-01-01' }, /future/], [PARKING, { tripId: '99' }, /trip was not found/], [PARKING, { tripId: '' }, /trip/]
  ] as const) await refused(owner.post('/api/expenses', { ...entry, ...change }), message);
  assert.deepEqual(await expenses(owner), []);
});

test('costs of a cancelled trip are expenses, and lower its result', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/trips/2/cancel', { endedAt: '2026-01-09T10:00', place: 'Town D', compensation: '1000' }));
  await ok(owner.post('/api/expenses', { ...PARKING, what: 'Empty run', amount: '1168', tripId: '2' }));
  assert.equal((await trip(owner, 2)).profit, -168_00);
  await refused(owner.post('/api/lines', { tripId: '2', kind: 'cost', amount: '5', reason: 'x' }), /extra or a deduction/);
});

test('an expense form opened before a payment was made cannot wipe the payment', async t => {
  const owner = await fleet(t), bill = { ...REPAIR, part: 'on', paidNow: '0' };
  await ok(owner.post('/api/expenses', bill));
  const [{ version }] = await expenses(owner);
  await ok(owner.post('/api/payments', { expenseId: '1', amount: '600', paidBy: 'business', paidOn: '2026-01-20' }));
  await refused(owner.put('/api/expenses/1', { ...bill, version }), /changed since/);
  await refused(owner.put('/api/payments/1', { amount: '500', paidBy: 'business', version }), /changed since/);
  const [saved] = await expenses(owner);
  assert.equal(saved.left, 17900_00);
  await ok(owner.put('/api/payments/1', { amount: '500', paidBy: 'business', version: saved.version }));
});

test('a truck expense stays with its truck when the trip it happened on is moved to another truck', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/expenses', REPAIR));
  await ok(owner.put('/api/trips/1', { ...LOAD, truckId: '2', endedAt: '2026-01-07T18:30' }));
  const [saved] = await expenses(owner);
  assert.deepEqual([saved.counts_in, saved.truck_id], ['truck', 1]);
  assert.deepEqual((await trip(owner, 1)).expenses, []);
});
