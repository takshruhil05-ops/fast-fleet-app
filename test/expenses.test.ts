import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { asked, loggedIn, madeUpPhoto, ok, refused, type Visitor } from './helpers.ts';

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
const page = async (owner: Visitor) => (await owner.get('/api/expenses')).json;
const category = async (owner: Visitor, name: string, kind?: string) => {
  const found = (await page(owner)).categories.find((c: any) => c.name === name && (!kind || c.kind === kind));
  assert.ok(found, `no category ${name}`);
  return String(found.id);
};
const REPAIR = { truckId: '1', amount: '18500', paidBy: 'business', spentOn: '2026-01-06' };

test('categories start with the agreed list and Hindi names, and can be added and renamed', async t => {
  const owner = await loggedIn(t), list = async () => (await page(owner)).categories;
  const find = async (name: string) => (await list()).find((c: any) => c.name === name);
  assert.equal((await list()).filter((c: any) => c.kind === 'trip').length, 12);
  assert.equal((await find('Loading')).hindi, 'लोडिंग');
  assert.equal((await find('Mechanic and repair')).kind, 'truck');
  const { id } = await ok(owner.post('/api/categories', { kind: 'trip', name: 'Weighing', hindi: 'धर्मकांटा' }));
  await ok(owner.put(`/api/categories/${id}`, { name: 'Weighbridge', hindi: 'कांटा' }));
  assert.deepEqual([(await find('Weighbridge')).hindi, await find('Weighing')], ['कांटा', undefined]);
  assert.deepEqual((await owner.get(`/api/categories/${id}/history`)).json[0].old_values, { name: 'Weighing', hindi: 'धर्मकांटा' });
  await refused(owner.post('/api/categories', { kind: 'trip', name: 'loading' }), /already/);
  await refused(owner.post('/api/categories', { kind: 'trip', name: ' ' }), /name/);
  await refused(owner.post('/api/categories', { kind: 'friend', name: 'Tea' }), /trip or/);
});

test('a repair during a trip links to the trip but reduces only truck profit', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/expenses', { ...REPAIR, categoryId: await category(owner, 'Mechanic and repair') }));
  await ok(owner.post('/api/expenses', { ...REPAIR, amount: '100', paidBy: 'driver', categoryId: await category(owner, 'Loading') }));
  const [loading, repair] = (await page(owner)).expenses;
  assert.deepEqual([repair.trip_id, repair.truck_id, repair.counts_in], [1, 1, 'truck']);
  assert.deepEqual([loading.trip_id, loading.counts_in, loading.payments[0].driver_id], [1, 'trip', 1]);
  const trip = (await owner.get('/api/trips')).json.trips.find((x: any) => x.id === 1);
  assert.equal(trip.costs, 100_00);
  assert.deepEqual(trip.expenses.map((e: any) => [e.amount, e.counts_in]), [[18500_00, 'truck'], [100_00, 'trip']]);
});

test('a trip cost needs a trip of that truck, and a truck cost does not', async t => {
  const owner = await fleet(t), loading = { ...REPAIR, amount: '100', categoryId: await category(owner, 'Loading') };
  await refused(owner.post('/api/expenses', { ...loading, truckId: '2' }), /trip/);
  await refused(owner.post('/api/expenses', { ...loading, truckId: '2', tripId: '1' }), /another truck/);
  await ok(owner.post('/api/expenses', { ...loading, truckId: '2', countsIn: 'truck' }));
  const [saved] = (await page(owner)).expenses;
  assert.deepEqual([saved.truck_id, saved.trip_id, saved.counts_in], [2, null, 'truck']);
});

test('a part-paid bill counts once in full, and payments cannot exceed what is left', async t => {
  const owner = await fleet(t), bill = { ...REPAIR, categoryId: await category(owner, 'Mechanic and repair'), part: 'on' };
  await refused(owner.post('/api/expenses', { ...bill, paidNow: '18500' }), /less than the full amount/);
  await refused(owner.post('/api/expenses', { ...bill, paidNow: '' }), /paid now/);
  await ok(owner.post('/api/expenses', { ...bill, paidNow: '8500' }));
  const one = async () => { const { expenses } = await page(owner); assert.equal(expenses.length, 1); return expenses[0]; };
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
  await ok(owner.post('/api/expenses', { ...REPAIR, paidBy: undefined, part: 'on', paidNow: '0', categoryId: await category(owner, 'Parts') }));
  const [saved] = (await page(owner)).expenses;
  assert.deepEqual([saved.left, saved.payments], [18500_00, []]);
});

test('who paid must be said, and "unknown" is allowed', async t => {
  const owner = await fleet(t), cost = { ...REPAIR, categoryId: await category(owner, 'Parts') };
  await refused(owner.post('/api/expenses', { ...cost, paidBy: undefined }), /who paid/);
  await refused(owner.post('/api/expenses', { ...cost, truckId: '2', paidBy: 'driver' }), /which driver/);
  await ok(owner.post('/api/expenses', { ...cost, paidBy: 'unknown' }));
  assert.deepEqual((await page(owner)).expenses[0].payments.map((p: any) => [p.paid_by, p.driver_id]), [['unknown', null]]);
  await ok(owner.put('/api/expenses/1', { ...cost, paidBy: 'driver' }));
  assert.deepEqual((await page(owner)).expenses[0].payments.map((p: any) => [p.paid_by, p.driver_id]), [['driver', 1]]);
});

test('an expense like a saved one is asked about, and changes keep the old values', async t => {
  const owner = await fleet(t), cost = { ...REPAIR, categoryId: await category(owner, 'Parts') };
  await ok(owner.post('/api/expenses', cost));
  const again = { ...cost, spentOn: '2026-01-07' };
  await ok(owner.post('/api/expenses', { ...again, [await asked(owner.post('/api/expenses', again), /Parts.*₹18,500.*same one/)]: true }));
  await ok(owner.post('/api/expenses', { ...cost, spentOn: '2026-01-20' }));
  await ok(owner.put('/api/expenses/1', { ...cost, amount: '18000', reason: 'Typed wrongly' }));
  const [change] = (await owner.get('/api/expenses/1/history')).json;
  assert.deepEqual([change.old_values, change.reason], [{ amount: 18500_00 }, 'Typed wrongly']);
  const saved = (await page(owner)).expenses.find((e: any) => e.id === 1);
  assert.deepEqual([saved.left, saved.payments[0].amount], [0, 18000_00]);
});

test('a wrong expense is refused with a plain reason, and nothing is saved', async t => {
  const owner = await fleet(t), cost = { ...REPAIR, categoryId: await category(owner, 'Parts') };
  for (const [change, message] of [
    [{ truckId: '' }, /truck/], [{ truckId: '99' }, /truck was not found/], [{ categoryId: '' }, /what it was for/], [{ categoryId: '999' }, /category was not found/],
    [{ categoryId: await category(owner, 'Insurance') }, /monthly/i], [{ amount: '0' }, /amount/], [{ amount: '' }, /amount/], [{ spentOn: '2099-01-01' }, /future/], [{ tripId: '99' }, /trip was not found/]
  ] as const) await refused(owner.post('/api/expenses', { ...cost, ...change }), message);
  assert.deepEqual((await page(owner)).expenses, []);
});

test('a border payment is marked "no receipt" unless someone says otherwise', async t => {
  const owner = await fleet(t), border = { ...REPAIR, amount: '200', categoryId: await category(owner, 'Border / en-route') };
  await ok(owner.post('/api/expenses', border));
  assert.equal((await page(owner)).expenses[0].no_receipt, true);
});

test('costs of a cancelled trip are expenses, and lower its result', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/trips/2/cancel', { endedAt: '2026-01-09T10:00', place: 'Town D', compensation: '1000' }));
  await ok(owner.post('/api/expenses', { ...REPAIR, amount: '1168', tripId: '2', categoryId: await category(owner, 'Other', 'trip') }));
  assert.equal((await owner.get('/api/trips')).json.trips.find((x: any) => x.id === 2).result, -168_00);
  await refused(owner.post('/api/lines', { tripId: '2', kind: 'cost', amount: '5', reason: 'x' }), /extra or a deduction/);
});

test('photos are attached, a repeated one says where it is used, and it is still allowed', async t => {
  const owner = await fleet(t), cost = { ...REPAIR, categoryId: await category(owner, 'Parts') };
  const first = await ok(owner.photo(madeUpPhoto('bill')));
  assert.deepEqual(first.used, []);
  await ok(owner.post('/api/expenses', { ...cost, photos: [{ hash: first.hash, source: first.source }] }));
  const [saved] = (await page(owner)).expenses;
  assert.equal(saved.photos.length, 1);
  assert.equal((await owner.get(`/api/photos/${saved.photos[0].hash}`)).headers.get('content-type'), 'image/jpeg');

  // The same picture shrunk on another phone has other bytes but came from the same file.
  const second = await ok(owner.photo(madeUpPhoto('bill, shrunk differently'), first.source));
  assert.match(second.used[0], /Parts.*Truck 1.*6 Jan 2026/);
  await ok(owner.post('/api/expenses', { ...cost, amount: '50', photos: [{ hash: second.hash, source: second.source }] }));

  await ok(owner.put('/api/expenses/1', { ...cost, gone: [saved.photos[0].id] }));
  const after = (await page(owner)).expenses;
  assert.deepEqual(after.map((e: any) => e.photos.length).sort(), [0, 1]);
});

test('a photo needs a login, must be a photo, and must have been sent', async t => {
  const owner = await fleet(t), { hash } = await ok(owner.photo(madeUpPhoto('bill')));
  await refused(owner.photo(Buffer.from('not a picture')), /photo/);
  await refused(owner.photo(Buffer.concat([madeUpPhoto('big'), Buffer.alloc(6_000_000)])), /too large/);
  await refused(owner.post('/api/expenses', { ...REPAIR, categoryId: await category(owner, 'Parts'), photos: [{ hash: 'f'.repeat(64), source: '' }] }), /photo/);
  assert.deepEqual((await page(owner)).expenses, []);
  const { Visitor } = await import('./helpers.ts');
  assert.equal((await new Visitor(owner.url).get(`/api/photos/${hash}`)).status, 401);
});

test('trips take a booking screenshot and delivery proof, and a missing proof shows', async t => {
  const owner = await fleet(t), one = async () => (await owner.get('/api/trips')).json.trips.find((x: any) => x.id === 1);
  assert.deepEqual((await one()).photos, []);
  const { hash, source } = await ok(owner.photo(madeUpPhoto('proof')));
  await ok(owner.put('/api/trips/1', { ...LOAD, endedAt: '2026-01-07T18:30', photos: [{ hash, source, kind: 'proof' }] }));
  assert.deepEqual((await one()).photos.map((p: any) => p.kind), ['proof']);
  await refused(owner.put('/api/trips/1', { ...LOAD, endedAt: '2026-01-07T18:30', photos: [{ hash, source, kind: 'selfie' }] }), /photo/);
});

test('an expense form opened before a payment was made cannot wipe the payment', async t => {
  const owner = await fleet(t), bill = { ...REPAIR, categoryId: await category(owner, 'Parts'), part: 'on', paidNow: '0' };
  await ok(owner.post('/api/expenses', bill));
  const { version } = (await page(owner)).expenses[0];
  await ok(owner.post('/api/payments', { expenseId: '1', amount: '600', paidBy: 'business', paidOn: '2026-01-20' }));
  await refused(owner.put('/api/expenses/1', { ...bill, version }), /changed since/);
  await refused(owner.put('/api/payments/1', { amount: '500', paidBy: 'business', version }), /changed since/);
  const [saved] = (await page(owner)).expenses;
  assert.equal(saved.left, 17900_00);
  await ok(owner.put('/api/payments/1', { amount: '500', paidBy: 'business', version: saved.version }));
});
