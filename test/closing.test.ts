import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { loggedIn, ok, refused, type Visitor } from './helpers.ts';
import { statement, toll, topUp } from './statement.ts';

const LOAD = { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000', feeKept: 'on', startedAt: '2026-01-05T08:00' };
const ENDED = '2026-01-07T18:30', DRIVEN = { endedAt: ENDED, odometer: '1640' };
const EDIT = { ...LOAD, ...DRIVEN, bhatta: '1500' };
const DIARY = { diary: true, tripId: '1', amount: '1900' };
const REST = { tripId: '1', amount: '11680', receivedBy: 'bank', receivedOn: '2026-01-09' };
const TOLL = toll({ at: '06-01-2026 10:00:00', id: '1', amount: 2600 });
/** Its last entry is more than two days after the trip ended. */
const STATEMENT = statement(TOLL, topUp('7-7', '04-01-2026 09:00:00', 3000), topUp('8-8', '10-01-2026 09:00:00', 3000));

/** The agreed example in section 4 of the spec: 640 km at 8 km per kg is 80 kg, at 92.75 rupees. The advance of 19,200 has come. */
async function example(t: TestContext) {
  const owner = await loggedIn(t);
  await ok(owner.post('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '100' }));
  await ok(owner.post('/api/drivers', { name: 'Driver A', truckId: '1' }));
  await ok(owner.put('/api/trucks/1/fuel-start', { at: '2026-01-05T08:00', odometer: '1000', full: 'on', price: '92.75', mileage: '8' }));
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.post('/api/receipts', { ...REST, amount: '19200', receivedOn: '2026-01-05' }));
  return owner;
}
const trip = async (owner: Visitor, id = 1) => (await owner.get('/api/trips')).json.trips.find((x: any) => x.id === id);
const close = (owner: Visitor) => owner.post('/api/trips/1/close');
async function complete(owner: Visitor) {
  await ok(owner.post('/api/unloading', { truckId: '1', ...DRIVEN, bhatta: '1500' }));
  await ok(owner.post('/api/expenses', DIARY));
  await ok(owner.post('/api/statements', { csv: STATEMENT }));
  await ok(owner.post('/api/receipts', REST));
}

test('the agreed example shows its costs while running, then 17,460 rupees, naming what is missing until it closes', async t => {
  const owner = await example(t);
  let now = await trip(owner);
  assert.deepEqual([now.profit, now.spent, now.missing, now.can_close], [null, 1120_00, [], false]);
  await refused(close(owner), /not unloaded/);

  await ok(owner.post('/api/unloading', { truckId: '1', ...DRIVEN }));
  now = await trip(owner);
  assert.deepEqual([now.stage, now.due, now.profit, now.estimated], ['delivered', 11680_00, 32000_00 - 1120_00 - 7420_00, true]);
  assert.deepEqual(now.missing, ['diary', 'tolls', 'bhatta', 'freight']);
  await refused(close(owner), /Diary total not entered.*FASTag statement.*bhatta.*Freight/);

  await ok(owner.put('/api/trips/1', EDIT));
  await ok(owner.post('/api/expenses', DIARY));
  await ok(owner.post('/api/statements', { csv: STATEMENT }));
  now = await trip(owner);
  assert.deepEqual([now.profit, now.missing, now.can_close], [17460_00, ['freight'], false]);
  await ok(owner.post('/api/receipts', REST));
  assert.equal((await trip(owner)).can_close, true);

  await ok(close(owner));
  now = await trip(owner);
  assert.deepEqual([now.stage, now.profit, now.estimated, now.can_close], ['closed', 17460_00, true, false]);
  await refused(close(owner), /already closed/);
});

test('a small rest that is written off lets a trip close, and lowers its profit', async t => {
  const owner = await example(t);
  await complete(owner);
  await ok(owner.put('/api/receipts/2', { ...REST, amount: '11600', rest: 'coming' }));
  await refused(close(owner), /Freight not fully received/);
  await ok(owner.post('/api/trips/1/write-off', { why: 'Rounded off' }));
  await ok(close(owner));
  assert.equal((await trip(owner)).profit, 17380_00);
});

test('a diary total that was taken out again counts as not entered', async t => {
  const owner = await example(t);
  await complete(owner);
  await ok(owner.put('/api/expenses/1', { ...DIARY, amount: '0' }));
  assert.deepEqual((await trip(owner)).missing, ['diary']);
});

test('a closed trip stays closed when something changes, and its history keeps the old profit and names the cause', async t => {
  const owner = await example(t);
  await complete(owner);
  await ok(close(owner));
  const latest = async () => { const [c] = (await owner.get('/api/trips/1/history')).json; return [c.old_values.profit, c.new_values.profit, c.reason]; };

  await ok(owner.post('/api/lines', { tripId: '1', kind: 'deduction', amount: '1000', reason: 'Shortage' }));
  const now = await trip(owner);
  assert.deepEqual([now.stage, now.profit], ['closed', 16460_00]);
  assert.deepEqual(await latest(), [17460_00, 16460_00, 'Profit was worked out again. An extra or deduction was added']);

  await ok(owner.put('/api/lines/1', { amount: '0', reason: 'Shortage' }));
  assert.deepEqual((await latest()).slice(0, 2), [16460_00, 17460_00]);
  // 85 kg to fill the tank, so 5 kg more was used than the 80 kg estimated.
  await ok(owner.post('/api/refills', { truckId: '1', quantity: '85', pump: '7883.75', full: 'on', odometer: '1640', filledAt: '2026-01-07T19:00' }));
  assert.deepEqual([(await trip(owner)).profit, (await trip(owner)).estimated], [16996_25, false]);
  assert.match((await latest())[2], /full refill on 7 Jan/);
  await ok(owner.post('/api/statements', { csv: statement(TOLL, toll({ at: '07-01-2026 10:00:00', id: '2', amount: 100 })) }));
  assert.deepEqual((await latest()).slice(0, 2), [16996_25, 16896_25]);
  await ok(owner.put('/api/expenses/1', { ...DIARY, amount: '2000' }));
  assert.deepEqual((await latest()).slice(0, 2), [16896_25, 16796_25]);
  await ok(owner.put('/api/trips/1', { ...EDIT, bhatta: '1600' }));
  assert.deepEqual((await latest()).slice(0, 2), [16796_25, 16696_25]);
  assert.equal((await trip(owner)).stage, 'closed');
});

test('a repair the driver paid for leaves trip profit unchanged', async t => {
  const owner = await example(t);
  await complete(owner);
  await ok(owner.post('/api/expenses', { countsIn: 'truck', truckId: '1', what: 'Repair', amount: '4000', paidBy: 'driver', spentOn: '2026-01-06' }));
  assert.equal((await trip(owner)).profit, 17460_00);
});

test('a load cancelled after the empty run loses 168 rupees, and is not closed', async t => {
  const owner = await example(t);
  await ok(owner.put('/api/trucks/1/fuel-start', { at: '2026-01-05T08:00', odometer: '1000', full: 'on', price: '92.80', mileage: '8' })); // 80 km is 10 kg, for the 928 rupees of the example
  await ok(owner.post('/api/trips/1/cancel', { endedAt: ENDED, place: 'Town D', compensation: '1000', odometer: '1080' }));
  assert.deepEqual((await trip(owner)).missing, ['tolls']);
  await ok(owner.post('/api/statements', { csv: statement(toll({ at: '06-01-2026 10:00:00', id: '1', amount: 240 }), topUp('7-7', '04-01-2026 09:00:00', 3000), topUp('8-8', '10-01-2026 09:00:00', 3000)) }));
  const now = await trip(owner);
  assert.deepEqual([now.stage, now.profit, now.missing, now.can_close], ['cancelled', -168_00, [], false]);
  await refused(close(owner), /cancelled/);
});

test('bhatta is refused when it is not an amount, and a closed trip can neither lose it nor go back to running', async t => {
  const owner = await example(t);
  await refused(owner.post('/api/unloading', { truckId: '1', ...DRIVEN, bhatta: 'lots' }), /bhatta/);
  await complete(owner);
  const { bhatta: _, ...old } = EDIT;
  await ok(owner.put('/api/trips/1', old)); // a form without the box leaves it alone
  assert.equal((await trip(owner)).bhatta, 1500_00);
  await ok(close(owner));
  await refused(owner.put('/api/trips/1', { ...EDIT, bhatta: '' }), /bhatta/);
  await refused(owner.put('/api/trips/1', { ...LOAD, reopen: 'on' }), /closed/);
});

test('a closed trip cannot lose its odometer, and moving it to another truck records only the profit that came of it', async t => {
  const owner = await example(t);
  await complete(owner);
  await ok(close(owner));
  await refused(owner.put('/api/trips/1', { ...EDIT, odometer: '' }), /odometer/);
  await ok(owner.post('/api/trucks', { name: 'Truck 2', registration: 'HR00T0002', fuel: 'CNG', fullTank: '100' }));
  await ok(owner.put('/api/trucks/2/fuel-start', { at: '2026-01-05T08:00', odometer: '1000', full: 'on', price: '90', mileage: '8' }));
  await ok(owner.put('/api/trips/1', { ...EDIT, truckId: '2' }));
  const profits = (await owner.get('/api/trips/1/history')).json.filter((c: any) => c.new_values.profit !== undefined).map((c: any) => c.new_values.profit);
  // Fuel is 220 rupees cheaper, and the 2,600 of tolls stay with the truck that paid them.
  assert.deepEqual(profits, [20280_00, 17460_00]);
});
