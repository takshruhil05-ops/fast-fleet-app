import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { asked, loggedIn, ok, refused, type Visitor } from './helpers.ts';

const LOAD = { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000', feeKept: 'on', startedAt: '2026-01-05T08:00' };
const START = { at: '2026-01-05T08:00', odometer: '1000', full: 'on', price: '90', mileage: '8' };
const FILL = { truckId: '1', quantity: '55', pump: '5225', full: 'on', odometer: '1,400', filledAt: '2026-01-09T19:00', paidBy: 'business' };

/** Truck 1, a CNG truck with a 100 kg tank, ran 240 km and then 160 km. Truck 2 is empty of records. */
async function fleet(t: TestContext, start: object | null = START) {
  const owner = await loggedIn(t);
  await ok(owner.post('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '100' }));
  await ok(owner.post('/api/trucks', { name: 'Truck 2', registration: 'HR00T0002', fuel: 'Diesel' }));
  await ok(owner.post('/api/drivers', { name: 'Driver A', truckId: '1' }));
  if (start) await ok(owner.put('/api/trucks/1/fuel-start', start));
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: '2026-01-07T18:30', odometer: '1240' }));
  await ok(owner.post('/api/trips', { ...LOAD, from: 'Town B', to: 'Town C', startedAt: '2026-01-07T18:30' }));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: '2026-01-09T18:30', odometer: '1400' }));
  return owner;
}
const fuel = async (owner: Visitor) => (await owner.get('/api/fuel')).json;
const trip = async (owner: Visitor, id: number) => (await owner.get('/api/trips')).json.trips.find((x: any) => x.id === id);
const texts = (page: any) => page.review.map((i: any) => i.text).join('|');
const used = async (owner: Visitor, id: number) => { const t = await trip(owner, id); return [t.fuel_milli, t.fuel_cost, t.fuel_km, t.fuel_state]; };

test('a full refill corrects both trips since the last one, and the old figures stay in their history', async t => {
  const owner = await fleet(t);
  assert.deepEqual(await used(owner, 1), [30_000, 2700_00, 240, 'estimated']);
  await ok(owner.post('/api/refills', FILL));
  assert.deepEqual(await used(owner, 1), [33_000, 2970_00, 240, 'real']);
  assert.deepEqual(await used(owner, 2), [22_000, 1980_00, 160, 'real']);
  const [change] = (await owner.get('/api/trips/1/history')).json;
  assert.deepEqual(change.old_values, { fuel_milli: 30_000, fuel_cost: 2700_00, fuel_state: 'estimated' });
  assert.match(change.reason, /full refill on 9 Jan/);
});

test('the truck shows 92.75 rupees per kg, and its fuel balances exactly', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/refills', FILL));
  const { trucks: [truck] } = await fuel(owner), b = truck.balance;
  assert.equal(truck.price, 92_75);
  assert.deepEqual(b, {
    start: { quantity: 100_000, value: 9000_00 }, bought: { quantity: 55_000, value: 5225_00 }, trips: { quantity: 55_000, value: 4950_00 },
    outside: { quantity: 0, value: 0 }, left: { quantity: 100_000, value: 9275_00 }
  });
});

test('money paid at the pump never counts as a trip cost', async t => {
  const owner = await fleet(t);
  const before = await trip(owner, 1);
  await ok(owner.post('/api/refills', { ...FILL, filledAt: '2026-01-06T10:00', odometer: '1100', full: '', quantity: '10', pump: '900' }));
  const after = await trip(owner, 1);
  assert.deepEqual([after.costs, after.due, after.fuel_cost], [before.costs, before.due, before.fuel_cost]);
  assert.equal((await owner.get('/api/expenses')).json.expenses.length, 0);
});

test('a refill is paid by the business with the pump amount, unless something else is entered', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/refills', { ...FILL, paidBy: undefined }));
  let [saved] = (await fuel(owner)).refills;
  assert.deepEqual([saved.quantity_milli, saved.pump_amount, saved.paid_amount, saved.paid_by, saved.driver_id, saved.odometer_km, saved.full, saved.filled_at],
    [55_000, 5225_00, 5225_00, 'business', null, 1400, true, '2026-01-09T13:30:00.000Z']);
  await ok(owner.put('/api/refills/1', { ...FILL, paidBy: 'driver' }));
  [saved] = (await fuel(owner)).refills;
  assert.deepEqual([saved.paid_by, saved.driver_id], ['driver', 1]);
  await refused(owner.post('/api/refills', { ...FILL, truckId: '2', paidBy: 'driver' }), /which driver/);
});

test('pump and payment gap, unusual price, tank size and odometer are each asked about, saved, and stay marked', async t => {
  const owner = await fleet(t);
  for (const [change, message, key] of [
    [{ paid: '5315' }, /Pump ₹5,225, paid ₹5,315/, 'gapOk'],
    [{ pump: '6000' }, /₹109\.09 per kg.*₹90/, 'priceOk'],
    [{ quantity: '101', pump: '9090' }, /101 kg is more than the full tank, 100 kg/, 'tankOk'],
    [{ odometer: '1399' }, /1,399 km is lower than 1,400 km on 9 Jan/, 'odometerOk']
  ] as const) {
    assert.equal(await asked(owner.post('/api/refills', { ...FILL, ...change }), message), key);
    assert.equal((await fuel(owner)).refills.length, 0);
    const { id } = await ok(owner.post('/api/refills', { ...FILL, ...change, [key]: true }));
    assert.match(texts(await fuel(owner)), message);
    // The same figures are not asked about again, and deleting takes the refill out.
    await ok(owner.put(`/api/refills/${id}`, { ...FILL, ...change }));
    await ok(owner.delete(`/api/refills/${id}`));
    assert.deepEqual((await fuel(owner)).refills, []);
    assert.deepEqual(await used(owner, 1), [30_000, 2700_00, 240, 'estimated']);
  }
});

test('a refill that looks like a saved one is asked about', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/refills', FILL));
  assert.equal(await asked(owner.post('/api/refills', { ...FILL, filledAt: '2026-01-09T21:00' }), /55 kg for ₹5,225.*same one/), 'notSame');
  await ok(owner.post('/api/refills', { ...FILL, truckId: '2', filledAt: '2026-01-09T21:00' }));
});

test('a wrong refill is refused with a plain reason, and nothing is saved', async t => {
  const owner = await fleet(t);
  for (const [change, message] of [
    [{ truckId: '' }, /truck/], [{ truckId: '9' }, /truck/], [{ quantity: '' }, /quantity/], [{ quantity: '0' }, /quantity/], [{ quantity: 'full' }, /quantity/],
    [{ pump: '' }, /pump/], [{ pump: '0' }, /pump/], [{ odometer: '12.5' }, /odometer/], [{ filledAt: '2099-01-01T10:00' }, /future/], [{ paidBy: 'bank' }, /who paid/]
  ] as const) await refused(owner.post('/api/refills', { ...FILL, ...change }), message);
  assert.equal((await fuel(owner)).refills.length, 0);
  await refused(owner.put('/api/refills/9', FILL), /not found/);
});

test('an old refill form cannot undo a newer change', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/refills', FILL));
  const { version } = (await fuel(owner)).refills[0];
  await ok(owner.put('/api/refills/1', { ...FILL, quantity: '56', version }));
  await refused(owner.put('/api/refills/1', { ...FILL, version }), /has changed/);
  assert.equal((await owner.get('/api/refills/1/history')).json[0].old_values.quantity_milli, 55_000);
});

test('without starting fuel, trips have no fuel figure until it is entered', async t => {
  const owner = await fleet(t, null);
  assert.deepEqual(await used(owner, 1), [null, null, null, null]);
  await ok(owner.put('/api/trucks/1/fuel-start', START));
  assert.deepEqual(await used(owner, 2), [20_000, 1800_00, 160, 'estimated']);
  await ok(owner.put('/api/trucks/1/fuel-start', { ...START, mileage: '10' }));
  assert.equal((await used(owner, 2))[0], 16_000);
  assert.equal((await owner.get('/api/trucks/1/fuel-start/history')).json.length, 2);
});

test('starting fuel can be an estimate, and a wrong entry is refused', async t => {
  const owner = await fleet(t, { ...START, full: '', quantity: '60.5' });
  assert.equal((await fuel(owner)).trucks[0].balance.start.quantity, 60_500);
  for (const [change, message] of [
    [{ full: '' }, /fuel in the tank/], [{ odometer: '' }, /odometer/], [{ price: '' }, /price/], [{ mileage: '0' }, /mileage/], [{ mileage: '' }, /mileage/], [{ at: '' }, /date/]
  ] as const) await refused(owner.put('/api/trucks/1/fuel-start', { ...START, ...change }), message);
  // Truck 2 has no full tank amount in Settings, so "full" alone does not say how much that is.
  await refused(owner.put('/api/trucks/2/fuel-start', START), /fuel in the tank/);
  await refused(owner.put('/api/trucks/9/fuel-start', START), /not found/);
});

test('changing a trip works its fuel out again', async t => {
  const owner = await fleet(t);
  const edit = { ...LOAD, endedAt: '2026-01-07T18:30' };
  await ok(owner.put('/api/trips/1', { ...edit, odometer: '1160' }));
  assert.deepEqual([(await used(owner, 1))[0], (await used(owner, 2))[0]], [20_000, 30_000]);
  await ok(owner.put('/api/trips/1', { ...edit, odometer: '' }));
  assert.deepEqual([await used(owner, 1), await used(owner, 2)], [[null, null, null, 'odometer'], [null, null, null, 'odometer']]);
  await ok(owner.put('/api/trips/1', { ...edit, odometer: '1240', truckId: '2' }));
  assert.deepEqual([(await used(owner, 1))[3], (await used(owner, 2))[0]], [null, 50_000]);
});

test('a cancelled trip has fuel for its empty run, and the next one starts from there', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/trips', { ...LOAD, startedAt: '2026-01-09T18:30' }));
  await ok(owner.post('/api/trips/3/cancel', { endedAt: '2026-01-10T10:00', place: 'Town X', odometer: '1480' }));
  assert.deepEqual(await used(owner, 3), [10_000, 900_00, 80, 'estimated']);
});

test('an odometer lower than before is asked about when unloading, cancelling and editing', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/trips', { ...LOAD, startedAt: '2026-01-09T18:30' }));
  const unloading = { truckId: '1', endedAt: '2026-01-10T10:00', odometer: '1300' };
  assert.equal(await asked(owner.post('/api/unloading', unloading), /lower than 1,400 km/), 'odometerOk');
  await asked(owner.post('/api/trips/3/cancel', { ...unloading, place: 'Town X' }), /lower than 1,400 km/);
  await ok(owner.post('/api/unloading', { ...unloading, odometerOk: true }));
  const edit = { ...LOAD, startedAt: '2026-01-09T18:30', endedAt: '2026-01-10T10:00' };
  await ok(owner.put('/api/trips/3', { ...edit, odometer: '1300' })); // already answered
  await asked(owner.put('/api/trips/3', { ...edit, odometer: '1200' }), /lower than 1,400 km/);
});

test('a refill moved to the right truck leaves the wrong one as it was', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/refills', FILL));
  await ok(owner.put('/api/refills/1', { ...FILL, truckId: '2' }));
  assert.deepEqual(await used(owner, 1), [30_000, 2700_00, 240, 'estimated']);
});

test('a starting odometer that does not fit the trips is asked about', async t => {
  const owner = await fleet(t, null);
  assert.equal(await asked(owner.put('/api/trucks/1/fuel-start', { ...START, odometer: '10000' }), /10,000 km is higher than 1,240 km/), 'odometerOk');
  await ok(owner.put('/api/trucks/1/fuel-start', { ...START, odometer: '10000', odometerOk: true }));
  await ok(owner.put('/api/trucks/1/fuel-start', { ...START, odometer: '10000', price: '91' })); // already answered
});

test('a low odometer accepted at unloading is listed to check', async t => {
  const owner = await fleet(t);
  assert.doesNotMatch(texts(await fuel(owner)), /lower than/);
  await ok(owner.put('/api/trips/2', { ...LOAD, from: 'Town B', to: 'Town C', startedAt: '2026-01-07T18:30', endedAt: '2026-01-09T18:30', odometer: '1200', odometerOk: true }));
  assert.match(texts(await fuel(owner)), /Odometer 1,200 km is lower than 1,240 km/);
});

test('each truck shows its latest odometer', async t => {
  const owner = await fleet(t), latest = async () => (await ok(owner.get('/api/fuel'))).trucks.map((k: any) => k.odometer_km);
  assert.equal((await latest())[0], 1400);
  await ok(owner.post('/api/refills', { truckId: '1', quantity: '10', pump: '900', odometer: '1450', filledAt: '2026-01-10T10:00' }));
  assert.equal((await latest())[0], 1450);
});
