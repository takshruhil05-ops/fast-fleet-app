import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closedExample, complete, DRIVEN, ENDED, example, LOAD, trip } from './example.ts';
import { asked, listed, ok, OWNER, refused, startApp, type Visitor } from './helpers.ts';
import { statement, toll } from './statement.ts';

const bin = async (owner: Visitor) => (await ok(owner.get('/api/bin'))).items;
const restore = async (owner: Visitor, item = 0, body = {}) => owner.post(`/api/bin/${(await bin(owner))[item].id}/restore`, body);
const PARKING = { countsIn: 'trip', tripId: '1', what: 'Parking', amount: '300', paidBy: 'driver', driverId: '1' };
const REFILL = { truckId: '1', quantity: '80', pump: '7420', full: 'on', odometer: '1640', filledAt: '2026-01-07T19:00' };

test('each kind of record is deleted, stops counting, and comes back as it was', async t => {
  const owner = await example(t);
  await complete(owner);
  await ok(owner.post('/api/statements', { csv: statement(toll({ at: '10-01-2026 10:00:00', id: '5', amount: 60 })) })); // explained only by the idle time
  await ok(owner.post('/api/trips', { ...LOAD, startedAt: '2026-01-14T08:00' }));
  const add = {
    expenses: PARKING, lines: { tripId: '1', kind: 'extra', amount: '500', reason: 'Waiting' }, receipts: { tripId: '2', amount: '700', receivedBy: 'driver', receivedOn: '2026-01-15' }, refills: REFILL,
    'driver-money': { driverId: '1', amount: '900', sentOn: '2026-01-08' }, costs: { belongs: '1', kind: 'loan', amount: '28000', every: 'month', startsOn: '2026-01-01' },
    payments: { amount: '100', paidBy: 'business', paidOn: '2026-01-08', expenseId: '3' }, idle: { truckId: '1', startedAt: '2026-01-09T08:00', endedAt: '2026-01-12T08:00' }
  };
  const all = async () => { const pages = []; for (const path of ['trips', 'fuel', 'driver-balances', 'expenses', 'fastag']) pages.push(JSON.stringify((await ok(owner.get(`/api/${path}`))), (key, value) => key === 'version' ? undefined : value)); return pages; };
  const ids: Record<string, number> = {};
  for (const [path, entry] of Object.entries(add)) {
    if (path === 'payments') await ok(owner.post('/api/expenses', { countsIn: 'truck', truckId: '1', what: 'Repair', amount: '4000', part: 'on', paidNow: '0', spentOn: '2026-01-06' }));
    ids[path] = (await ok(owner.post(`/api/${path}`, entry))).id;
  }
  const before = await all(), history = async (path: string) => (await ok(owner.get(`/api/${path}/${ids[path]}/history`)));
  for (const path of Object.keys(add)) {
    await ok(owner.delete(`/api/${path}/${ids[path]}`, { reason: 'Wrong entry' }));
    assert.notDeepEqual(await all(), before, path);
    const [item, ...more] = await bin(owner);
    assert.deepEqual([more.length, item.reason, item.person], [0, 'Wrong entry', 'owner']);
    await refused(owner.delete(`/api/${path}/${ids[path]}`), /not found/);
    await ok(restore(owner));
    assert.deepEqual(await all(), before, path);
    assert.deepEqual([(await bin(owner)).length, (await history(path)).slice(0, 2).map((c: any) => c.new_values.deleted)], [0, [false, true]]);
  }
});

test('a trip is deleted with its money, expenses and tolls, and all of it comes back', async t => {
  const owner = await example(t);
  await complete(owner);
  await ok(owner.post('/api/statements', { csv: statement(toll({ at: '08-01-2026 10:00:00', id: '9', amount: 50 })) }));
  const [late] = await ok(owner.get('/api/trucks/1/tolls'));
  await ok(owner.post('/api/tolls/place', { ids: [late.id], place: '1' })); // a person's own answer, against the times
  await ok(owner.post('/api/expenses', { countsIn: 'truck', truckId: '1', what: 'Repair', amount: '4000', paidBy: 'business', spentOn: '2026-01-06' }));
  const before = await trip(owner), pages = async () => [await trip(owner), (await ok(owner.get('/api/driver-balances'))).drivers[0].balance];
  const was = await pages();

  await ok(owner.delete('/api/trips/1'));
  assert.deepEqual((await owner.get('/api/trips')).json.trips, []);
  const { expenses } = await ok(owner.get('/api/expenses'));
  assert.deepEqual(expenses.map((e: any) => [e.what, e.trip_id]), [['Repair', null]]); // the truck's own cost stays
  assert.ok((await ok(owner.get('/api/trucks/1/tolls'))).every((x: any) => x.trip_id === null));
  assert.match((await bin(owner))[0].title, /Town A to Town B/);

  await ok(restore(owner));
  const now = (await pages())[0], plain = ({ expenses, ...x }: any) => ({ ...x, expenses: expenses.map(({ version, ...e }: any) => e) });
  assert.deepEqual(plain(now), plain(before));
  assert.deepEqual((await pages())[1], was[1]);
  assert.equal(now.tolls, 2650_00);
});

test('deleting from a closed trip, or the closed trip itself, lists it and asks why', async t => {
  const owner = await closedExample(t);
  assert.deepEqual(await listed(owner.delete('/api/expenses/1')), [['Town A to Town B', 17460_00, 19360_00]]);
  await ok(owner.delete('/api/expenses/1', { closedOk: true, closedReason: 'Wrong trip' }));
  assert.equal((await trip(owner)).profit, 19360_00);
  assert.deepEqual(await listed(restore(owner)), [['Town A to Town B', 19360_00, 17460_00]]);
  await ok(restore(owner, 0, { closedOk: true, closedReason: 'It was right' }));

  assert.deepEqual(await listed(owner.delete('/api/trips/1')), [['Town A to Town B', 17460_00, null]]);
  await ok(owner.delete('/api/trips/1', { closedOk: true, closedReason: 'Never ran' }));
  await ok(restore(owner));
  assert.deepEqual([(await trip(owner)).stage, (await trip(owner)).profit], ['closed', 17460_00]);
});

test('what no longer fits cannot be restored, and says why', async t => {
  const owner = await example(t);
  const { id } = await ok(owner.post('/api/expenses', PARKING));
  await ok(owner.delete(`/api/expenses/${id}`));
  await ok(owner.delete('/api/trips/1'));
  await refused(restore(owner, 1), /First restore .*Town A to Town B/);
  await ok(owner.post('/api/trips', { ...LOAD, from: 'Town C', to: 'Town D' }));
  await refused(restore(owner, 0), /still on Town C to Town D/);
  await ok(owner.delete('/api/trips/2'));
  await ok(restore(owner, 1));
  await ok(restore(owner, 1));
  assert.equal((await trip(owner)).costs, 300_00);

  const bill = await ok(owner.post('/api/expenses', { ...PARKING, what: 'Rope', amount: '1000', part: 'on', paidNow: '400' })), pay = { expenseId: String(bill.id), amount: '600', paidBy: 'business' };
  const paid = await ok(owner.post('/api/payments', pay));
  await ok(owner.delete(`/api/payments/${paid.id}`));
  await ok(owner.post('/api/payments', pay));
  await refused(restore(owner, 0), /paid already/);
});

test('idle time that overlaps something since cannot be restored', async t => {
  const owner = await example(t), idle = { truckId: '1', startedAt: '2026-01-08T08:00' };
  await ok(owner.post('/api/unloading', { truckId: '1', ...DRIVEN }));
  const { id } = await ok(owner.post('/api/idle', idle));
  await ok(owner.delete(`/api/idle/${id}`));
  await ok(owner.post('/api/idle', { ...idle, startedAt: '2026-01-09T08:00' }));
  await refused(restore(owner), /already marked idle/);
});

test('erasing for good is switched off', async t => {
  const owner = await example(t);
  await ok(owner.delete('/api/trips/1'));
  assert.equal((await ok(owner.get('/api/bin'))).can_erase, false);
  await refused(owner.post('/api/bin/1/erase', { reason: 'Test', sure: true }), /switched off/);
  await ok(restore(owner));
});

test('where erasing is switched on, it needs a reason and a second answer, and leaves only a short note', async t => {
  const owner = await example(t, { allowErase: true });
  await ok(owner.delete('/api/trips/1'));
  await refused(owner.post('/api/bin/1/erase'), /reason/);
  assert.equal(await asked(owner.post('/api/bin/1/erase', { reason: 'Older than 8 years' }), /cannot be undone/), 'sure');
  await ok(owner.post('/api/bin/1/erase', { reason: 'Older than 8 years', sure: true }));
  const [note] = await bin(owner);
  assert.deepEqual([note.title, note.about, note.amount, note.erase_reason], ['Trip', null, null, 'Older than 8 years']);
  assert.ok(note.erased_at);
  await refused(restore(owner), /erased/);
  assert.doesNotMatch(JSON.stringify((await owner.get('/api/trips/1/history')).json), /Town/);
});

test('an amount cannot be changed to 0: the entry is deleted instead', async t => {
  const owner = await example(t);
  await ok(owner.post('/api/expenses', PARKING));
  await ok(owner.post('/api/refills', { ...REFILL, filledAt: ENDED }));
  await refused(owner.put('/api/expenses/1', { ...PARKING, amount: '0' }), /more than ₹0/);
  await refused(owner.put('/api/receipts/1', { tripId: '1', amount: '0', receivedBy: 'bank', receivedOn: '2026-01-05' }), /more than ₹0/);
  await refused(owner.put('/api/refills/1', { ...REFILL, quantity: '0' }), /more than 0/);
});

test('deleting a trip gives back the idle time it had cut, and restoring cuts it again', async t => {
  const owner = await example(t), idle = async () => (await ok(owner.get('/api/trips'))).trucks[0].idle;
  await ok(owner.post('/api/unloading', { truckId: '1', ...DRIVEN }));
  await ok(owner.post('/api/idle', { truckId: '1', startedAt: '2026-01-08T08:00' }));
  const before = await idle();
  for (const more of [{ startedAt: '2026-01-12T08:00' }, { startedAt: '2026-01-10T08:00', endedAt: '2026-01-11T08:00', odometer: '1700' }, { startedAt: '2026-01-07T19:00', endedAt: '2026-01-11T08:00', odometer: '1700' }]) {
    const { id } = await ok(owner.post('/api/trips', { ...LOAD, ...more })), cut = await idle();
    assert.notDeepEqual(cut, before);
    for (const _ of [1, 2]) {
      await ok(owner.delete(`/api/trips/${id}`));
      assert.deepEqual(await idle(), before);
      await ok(restore(owner));
      const again = await idle();
      assert.deepEqual([again?.started_at, again?.ended_at], [cut?.started_at, cut?.ended_at]);
    }
    await ok(owner.delete(`/api/trips/${id}`));
  }
});

test('a closed trip that comes back with another profit is listed', async t => {
  const owner = await closedExample(t);
  await ok(owner.delete('/api/trips/1', { closedOk: true, closedReason: 'Mistake' }));
  await ok(owner.post('/api/refills', { truckId: '1', quantity: '40', pump: '4000', odometer: '1320', filledAt: '2026-01-06T12:00', priceOk: true }));
  const [[route, was, now]] = await listed(restore(owner)) as [[string, number, number]];
  assert.deepEqual([route, was], ['Town A to Town B', 17460_00]);
  assert.ok(now < was);
});

test('a trip without an odometer can be restored before a closed one, which is listed', async t => {
  const owner = await example(t), first = { ...LOAD, from: 'Town C', to: 'Town A', startedAt: '2026-01-02T08:00', endedAt: '2026-01-04T18:00' };
  await ok(owner.put('/api/trucks/1/fuel-start', { at: '2026-01-01T08:00', odometer: '1000', full: 'on', price: '92.75', mileage: '8' }));
  const { id } = await ok(owner.post('/api/trips', first));
  await ok(owner.delete(`/api/trips/${id}`));
  await complete(owner);
  await ok(owner.post('/api/trips/1/close'));
  assert.equal((await listed(restore(owner))).length, 1);
  await ok(restore(owner, 0, { closedOk: true, closedReason: 'It did run' }));
  assert.equal((await trip(owner, id)).stage, 'delivered');
});

test('a truck expense that still notes a trip of another truck does not stop that trip from being deleted', async t => {
  const app = await startApp(t), owner = app.visitor();
  await owner.post('/api/setup', OWNER);
  for (const n of [1, 2]) await ok(owner.post('/api/trucks', { name: `Truck ${n}`, registration: `HR00T000${n}`, fuel: 'CNG' }));
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.post('/api/expenses', { countsIn: 'truck', truckId: '2', what: 'Repair', amount: '4000', paidBy: 'business', spentOn: '2026-01-06' }));
  await app.db.query('UPDATE expense SET trip_id = 1'); // as older versions of the app left it
  await ok(owner.delete('/api/trips/1'));
});
