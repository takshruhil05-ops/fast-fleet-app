import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { loggedIn, type Visitor } from './helpers.ts';

const LOAD = { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32,000', feeKept: 'on', startedAt: '2026-01-05T08:00' };
const ENDED = '2026-01-07T18:30';

/** Two trucks; Driver A drives the first. */
async function fleet(t: TestContext) {
  const owner = await loggedIn(t);
  await owner.post('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG' });
  await owner.post('/api/trucks', { name: 'Truck 2', registration: 'HR00T0002', fuel: 'Diesel' });
  await owner.post('/api/drivers', { name: 'Driver A', truckId: '1' });
  return owner;
}
const trips = async (owner: Visitor) => (await owner.get('/api/trips')).json.trips;
const ok = async (sent: ReturnType<Visitor['post']>) => { const res = await sent; assert.equal(res.status, 200, res.text); return res.json; };
const refused = async (sent: ReturnType<Visitor['post']>, message: RegExp) => { const res = await sent; assert.equal(res.status, 400, res.text); assert.match(res.json.error, message); };
const asked = async (sent: ReturnType<Visitor['post']>, message: RegExp) => { const res = await sent; assert.equal(res.status, 409, res.text); assert.match(res.json.question, message); return res.json.key as string; };

test('a trip is started, unloaded and part paid, and 11,680 rupees is still due', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/trips', LOAD));
  let [trip] = await trips(owner);
  assert.equal(trip.stage, 'running');
  assert.equal(trip.driver_id, 1);
  assert.equal(trip.fee, 1120_00);
  assert.equal(trip.started_at, '2026-01-05T02:30:00.000Z');

  await ok(owner.post('/api/receipts', { tripId: '1', amount: '19200', receivedBy: 'bank', receivedOn: '2026-01-05' }));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: ENDED }));
  [trip] = await trips(owner);
  assert.equal(trip.stage, 'delivered');
  assert.equal(trip.ended_at, '2026-01-07T13:00:00.000Z');
  assert.equal(trip.due, 11680_00);
});

test('the platform fee fills in by load source, and a typed one is kept', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/trips', { ...LOAD, source: 'Raaho' }));
  await ok(owner.post('/api/trips', { ...LOAD, truckId: '2', source: 'Transporter' }));
  const fees = async () => Object.fromEntries((await trips(owner)).map((x: any) => [x.truck_id, x.fee]));
  assert.deepEqual(await fees(), { 1: 99_00, 2: 0 });
  await ok(owner.put('/api/trips/1', { ...LOAD, source: 'Raaho', fee: '150.50' }));
  assert.equal((await fees())[1], 150_50);
});

test('a second running trip, and unloading that cannot be right, are refused', async t => {
  const owner = await fleet(t);
  await refused(owner.post('/api/unloading', { truckId: '1', endedAt: ENDED }), /no running trip/);
  await ok(owner.post('/api/trips', LOAD));
  await refused(owner.post('/api/trips', { ...LOAD, startedAt: '2026-01-06T08:00' }), /still on Town A to Town B/);
  await refused(owner.post('/api/unloading', { truckId: '1', endedAt: '2026-01-05T07:59' }), /before the trip began/);
  await refused(owner.post('/api/unloading', { truckId: '1', endedAt: '2026-02-30T10:00' }), /date and time/);
  await refused(owner.post('/api/unloading', { truckId: '1', endedAt: '2099-01-01T10:00' }), /future/);
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: ENDED }));
  await refused(owner.post('/api/unloading', { truckId: '1', endedAt: ENDED }), /no running trip/);
  assert.equal((await trips(owner)).length, 1);
});

test('the next trip begins where the last one ended, and dates on one truck cannot overlap', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: ENDED }));
  await refused(owner.post('/api/trips', { ...LOAD, startedAt: '2026-01-07T18:29' }), /overlap/);
  const { startedAt: _, ...load } = LOAD;
  await ok(owner.post('/api/trips', { ...load, from: 'Town B', to: 'Town C' }));
  const second = (await trips(owner)).find((x: any) => x.id === 2);
  assert.equal(second.started_at, '2026-01-07T13:00:00.000Z');
  await refused(owner.put('/api/trips/1', { ...LOAD, endedAt: '2026-01-08T10:00' }), /overlap/);
  await refused(owner.put('/api/trips/1', { ...LOAD, reopen: 'on' }), /still on Town B to Town C/);
});

test('a small rest is asked about, and is written off only with a reason', async t => {
  const owner = await fleet(t), money = { tripId: '1', receivedBy: 'driver', receivedOn: '2026-01-08' };
  await ok(owner.post('/api/trips', LOAD));
  await refused(owner.post('/api/receipts', { ...money, amount: '29880' }), /₹1,000 is left/);
  await refused(owner.post('/api/receipts', { ...money, amount: '29880', rest: 'never' }), /reason/);
  assert.equal((await trips(owner))[0].receipts.length, 0);

  await ok(owner.post('/api/receipts', { ...money, amount: '29880', rest: 'coming' }));
  assert.equal((await trips(owner))[0].due, 1000_00);
  await refused(owner.post('/api/trips/1/write-off', {}), /reason/);
  await ok(owner.post('/api/trips/1/write-off', { why: 'Customer rounded it off' }));
  const [trip] = await trips(owner);
  assert.deepEqual([trip.due, trip.written_off, trip.write_off_reason], [0, 1000_00, 'Customer rounded it off']);
  await refused(owner.post('/api/trips/1/write-off', { why: 'Again' }), /₹1,000 or less/);
});

test('a write-off chosen with the last receipt is saved with it', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.post('/api/receipts', { tripId: '1', amount: '30500', receivedBy: 'bank', receivedOn: '2026-01-08', rest: 'never', why: 'Short paid' }));
  const [trip] = await trips(owner);
  assert.deepEqual([trip.due, trip.written_off], [0, 380_00]);
  // More than 1,000 left is not a small rest, so nothing is asked or written off.
  await ok(owner.post('/api/trips', { ...LOAD, truckId: '2' }));
  await ok(owner.post('/api/receipts', { tripId: '2', amount: '29879', receivedBy: 'bank', receivedOn: '2026-01-08' }));
});

test('unusual freight, more than is due and a repeated receipt are asked about, and can still be saved', async t => {
  const owner = await fleet(t);
  const low = { ...LOAD, freight: '4999' };
  await ok(owner.post('/api/trips', { ...low, [await asked(owner.post('/api/trips', low), /₹4,999/)]: true }));
  await asked(owner.post('/api/trips', { ...LOAD, truckId: '2', freight: '200001' }), /₹2,00,001/);

  await ok(owner.post('/api/trips', { ...LOAD, truckId: '2' }));
  const half = { tripId: '2', amount: '15440', receivedBy: 'bank', receivedOn: '2026-01-08' };
  await ok(owner.post('/api/receipts', half));
  await ok(owner.post('/api/receipts', { ...half, [await asked(owner.post('/api/receipts', half), /same one/)]: true }));
  const more = { ...half, amount: '100' };
  await ok(owner.post('/api/receipts', { ...more, [await asked(owner.post('/api/receipts', more), /₹100 more than is due/)]: true }));
  assert.equal((await trips(owner)).find((x: any) => x.id === 2).due, -100_00);
});

test('a cancelled trip has its own compensation and costs, and frees the truck', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/trips', LOAD));
  await refused(owner.post('/api/lines', { tripId: '1', kind: 'cost', amount: '1168', reason: 'Empty run' }), /cancelled/);
  await refused(owner.post('/api/trips/1/cancel', { endedAt: '2026-01-04T08:00', place: 'Town D' }), /before the trip began/);
  await refused(owner.post('/api/trips/1/cancel', { endedAt: ENDED, place: '' }), /where/i);
  await ok(owner.post('/api/trips/1/cancel', { endedAt: ENDED, place: 'Town D', compensation: '1000' }));
  await ok(owner.post('/api/lines', { tripId: '1', kind: 'cost', amount: '1168', reason: 'Empty run' }));
  let [trip] = await trips(owner);
  assert.deepEqual([trip.stage, trip.cancel_place, trip.fee, trip.due, trip.result], ['cancelled', 'Town D', 0, 1000_00, -168_00]);
  await refused(owner.post('/api/trips/1/cancel', { endedAt: ENDED, place: 'Town D' }), /running/);

  // A cancellation made by mistake can be undone, and the freight and fee are as they were.
  await ok(owner.put('/api/trips/1', { ...LOAD, reopen: 'on' }));
  [trip] = await trips(owner);
  assert.deepEqual([trip.stage, trip.fee, trip.ended_at], ['running', 1120_00, null]);
  await ok(owner.post('/api/trips/1/cancel', { endedAt: ENDED, place: 'Town D' }));
  await ok(owner.post('/api/trips', { ...LOAD, startedAt: '' }));
});

test('extras, deductions, GST and tax held back change what is due', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/trips', { ...LOAD, gst: '1600', tds: '320' }));
  assert.equal((await trips(owner))[0].due, 30880_00, 'GST and TDS count only when ticked');
  await ok(owner.put('/api/trips/1', { ...LOAD, tax: 'on', gst: '1600', tds: '320' }));
  await ok(owner.post('/api/lines', { tripId: '1', kind: 'extra', amount: '500', reason: 'Waiting' }));
  await refused(owner.post('/api/lines', { tripId: '1', kind: 'deduction', amount: '1000', reason: '' }), /reason/);
  await ok(owner.post('/api/lines', { tripId: '1', kind: 'deduction', amount: '1000', reason: 'Shortage' }));
  assert.equal((await trips(owner))[0].due, 31660_00);
});

test('every change to a trip, receipt or line keeps the old value, date and person', async t => {
  const owner = await fleet(t), receipt = { tripId: '1', amount: '19200', receivedBy: 'bank', receivedOn: '2026-01-05' };
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.post('/api/receipts', receipt));
  await ok(owner.post('/api/lines', { tripId: '1', kind: 'extra', amount: '500', reason: 'Waiting' }));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: ENDED }));
  await ok(owner.put('/api/trips/1', { ...LOAD, freight: '33000', fee: '1120', endedAt: ENDED, reason: 'Typed wrongly' }));
  await ok(owner.put('/api/receipts/1', { ...receipt, amount: '19000', receivedBy: 'driver' }));
  await ok(owner.put('/api/lines/1', { tripId: '1', kind: 'extra', amount: '600', reason: 'Waiting' }));

  const [edit, unloaded, made] = (await owner.get('/api/trips/1/history')).json;
  assert.deepEqual([edit.old_values, edit.new_values, edit.reason, edit.person], [{ freight: 32000_00 }, { freight: 33000_00 }, 'Typed wrongly', 'owner']);
  assert.deepEqual(unloaded.old_values, { ended_at: null });
  assert.equal(made.old_values, null);
  assert.deepEqual((await owner.get('/api/receipts/1/history')).json[0].old_values, { amount: 19200_00, received_by: 'bank' });
  assert.deepEqual((await owner.get('/api/lines/1/history')).json[0].old_values, { amount: 500_00 });
});

test('the date money is due follows the delivery proof', async t => {
  const owner = await fleet(t), edit = { ...LOAD, endedAt: ENDED };
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: ENDED }));
  await refused(owner.put('/api/trips/1', { ...edit, proofSent: '2026-01-09', proofApproved: '2026-01-08' }), /approved before/);
  await ok(owner.put('/api/trips/1', { ...edit, proofSent: '2026-01-08', proofApproved: '2026-01-09' }));
  assert.equal((await trips(owner))[0].due_on, '2026-01-12');
  await ok(owner.put('/api/trips/1', { ...edit, dueTerms: '2026-01-20', proofApproved: '2026-01-09', proofSent: '2026-01-08' }));
  assert.equal((await trips(owner))[0].due_on, '2026-01-20');
});

test('a wrong trip or receipt entry is refused with a plain reason, and nothing is saved', async t => {
  const owner = await fleet(t);
  for (const [change, message] of [
    [{ truckId: '' }, /truck/], [{ truckId: '99' }, /truck was not found/], [{ from: ' ' }, /from/], [{ to: '' }, /to/], [{ source: 'Friend' }, /FR8, Raaho or Transporter/],
    [{ freight: '' }, /freight/], [{ freight: '0' }, /freight/], [{ freight: '-5' }, /freight/], [{ freight: '10.555' }, /freight/], [{ fee: 'lots' }, /fee/], [{ driverId: '99' }, /driver was not found/]
  ] as const) await refused(owner.post('/api/trips', { ...LOAD, ...change }), message);
  assert.deepEqual(await trips(owner), []);
  await ok(owner.post('/api/trips', LOAD));
  const receipt = { tripId: '1', amount: '100', receivedBy: 'bank', receivedOn: '2026-01-08' };
  for (const [change, message] of [
    [{ tripId: '9' }, /trip was not found/], [{ tripId: '' }, /trip/], [{ amount: '' }, /amount/], [{ receivedBy: 'friend' }, /bank or the driver/], [{ receivedOn: '2026-13-01' }, /date/], [{ receivedOn: '2099-01-01' }, /future/]
  ] as const) await refused(owner.post('/api/receipts', { ...receipt, ...change }), message);
  assert.equal((await trips(owner))[0].receipts.length, 0);
});

test('cancelling, or undoing it, leaves nothing behind from the other amount', async t => {
  const owner = await fleet(t), cancel = { endedAt: ENDED, place: 'Town D', compensation: '1000' };
  await ok(owner.post('/api/trips', { ...LOAD, tax: 'on', gst: '1600', tds: '320' }));
  await ok(owner.post('/api/receipts', { tripId: '1', amount: '31780', receivedBy: 'bank', receivedOn: '2026-01-06', rest: 'never', why: 'Short paid' }));
  await ok(owner.put('/api/receipts/1', { tripId: '1', amount: '0', receivedBy: 'bank', receivedOn: '2026-01-06' }));
  await ok(owner.post('/api/trips/1/cancel', cancel));
  let [trip] = await trips(owner);
  assert.deepEqual([trip.due, trip.result], [1000_00, 1000_00]);

  await ok(owner.post('/api/trips/1/write-off', { why: 'They refused' }));
  await ok(owner.put('/api/trips/1', { ...LOAD, tax: 'on', gst: '1600', tds: '320', reopen: 'on' }));
  [trip] = await trips(owner);
  assert.equal(trip.due, 32160_00);
});

test('an edit form opened before the trip was unloaded cannot wipe what was entered since', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: ENDED, odometer: '45,200' }));
  await refused(owner.put('/api/trips/1', LOAD), /changed since/);
  assert.equal((await trips(owner))[0].odometer_km, 45200);
});
