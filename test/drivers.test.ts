import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { asked, loggedIn, ok, OWNER, refused, type Visitor } from './helpers.ts';

const TRUCK = { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', bhatta: '1500', salary: '15500' };
const LOAD = { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000', feeKept: 'on', startedAt: '2026-01-05T08:00' };
const ENDED = '2026-01-07T18:30';

/** Driver A drives truck 1 from 1 January 2026, and it is now `now`. */
async function fleet(t: TestContext, now = '2026-01-20T06:00:00Z') {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T04:00:00Z') });
  const owner = await loggedIn(t);
  await ok(owner.post('/api/trucks', TRUCK));
  await ok(owner.post('/api/trucks', { ...TRUCK, name: 'Truck 2', registration: 'HR00T0002', salary: '31000' }));
  await ok(owner.post('/api/drivers', { name: 'Driver A', truckId: '1' }));
  await goTo(t, owner, now);
  return owner;
}
/** Moves the clock, and logs in again because a login lasts 30 days. */
async function goTo(t: TestContext, owner: Visitor, now: string) {
  t.mock.timers.setTime(Date.parse(now));
  await ok(owner.post('/api/login', OWNER));
}
const driver = async (owner: Visitor, id = 1) => (await ok(owner.get('/api/driver-balances'))).drivers.find((d: any) => d.id === id);
const trip = async (owner: Visitor) => (await owner.get('/api/trips')).json.trips[0];
const SENT = { driverId: '1', amount: '15000', sentOn: '2026-01-10' };

test('every kind of driver money is a line in one balance, ending at 2,484 rupees', async t => {
  const owner = await fleet(t), owed = async () => (await driver(owner)).balance;
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: ENDED, bhatta: '1416' }));
  await ok(owner.post('/api/expenses', { countsIn: 'truck', truckId: '1', what: 'Clutch repair', amount: '16000', paidBy: 'driver', spentOn: '2026-01-08' }));
  assert.equal(await owed(), 17416_00);
  await ok(owner.post('/api/driver-money', SENT));
  assert.equal(await owed(), 2416_00);
  await ok(owner.post('/api/receipts', { tripId: '1', amount: '6000', receivedBy: 'driver', receivedOn: '2026-01-11' }));
  await ok(owner.post('/api/refills', { truckId: '1', quantity: '60', pump: '5568', filledAt: '2026-01-12T09:00', paidBy: 'driver', driverId: '1' }));
  assert.equal(await owed(), 1984_00);
  await ok(owner.post('/api/expenses', { diary: true, tripId: '1', amount: '500', spentOn: '2026-01-13' }));
  assert.equal(await owed(), 2484_00);
  assert.deepEqual((await driver(owner)).lines.map((l: any) => l.kind), ['bhatta', 'expense', 'sent', 'freight', 'refill', 'expense']);
  // What the bank received, the business paid, or nobody is sure about stays out.
  await ok(owner.post('/api/receipts', { tripId: '1', amount: '700', receivedBy: 'bank', receivedOn: '2026-01-11' }));
  await ok(owner.post('/api/expenses', { countsIn: 'truck', truckId: '1', what: 'Bulb', amount: '90', paidBy: 'unknown', spentOn: '2026-01-08' }));
  assert.equal(await owed(), 2484_00);
});

test('bhatta is added at unloading from the truck\'s setting, and can be edited', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/trips', LOAD));
  assert.equal((await driver(owner)).balance, 0);
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: ENDED }));
  assert.equal((await trip(owner)).bhatta, 1500_00);
  assert.equal((await driver(owner)).balance, 1500_00);
  await ok(owner.put('/api/trips/1', { ...LOAD, endedAt: ENDED, bhatta: '1700' }));
  assert.equal((await driver(owner)).balance, 1700_00);
  // A new setting is for later trips only.
  await ok(owner.put('/api/trucks/1', { ...TRUCK, bhatta: '2000' }));
  assert.equal((await driver(owner)).balance, 1700_00);
});

test('a cancelled trip adds no bhatta by itself', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.post('/api/trips/1/cancel', { endedAt: ENDED, place: 'Town C' }));
  assert.equal((await driver(owner)).balance, 0);
});

test('salary is added once, on the last day of the month, and can be edited', async t => {
  const owner = await fleet(t, '2026-01-30T06:00:00Z');
  assert.deepEqual((await driver(owner)).lines, []);
  await goTo(t, owner, '2026-01-30T18:31:00Z'); // 31 January in India
  await driver(owner);
  const { lines: [line], balance } = await driver(owner);
  assert.deepEqual([line.kind, line.on, line.amount, balance], ['salary', '2026-01-31', 15500_00, 15500_00]);
  await ok(owner.put(`/api/salaries/${line.id}`, { amount: '15000', reason: 'Two days off' }));
  assert.equal((await driver(owner)).balance, 15000_00);
  const [edit, added] = (await owner.get(`/api/salaries/${line.id}/history`)).json;
  assert.deepEqual([edit.old_values, edit.reason, added.person], [{ amount: 15500_00 }, 'Two days off', 'Fast Fleet']);
  await refused(owner.put(`/api/salaries/${line.id}`, { amount: '' }), /salary/);
});

test('salary is split by days when the driver changes truck', async t => {
  const owner = await fleet(t, '2026-01-10T06:00:00Z');
  await ok(owner.put('/api/drivers/1', { name: 'Driver A', truckId: '2' }));
  await goTo(t, owner, '2026-02-03T06:00:00Z');
  assert.deepEqual((await driver(owner)).lines.map((l: any) => [l.truck_id, l.amount, l.days]), [[1, 5000_00, 10], [2, 21000_00, 21]]);
});

test('a new salary leaves finished months alone, and one entered late fills them in', async t => {
  const owner = await fleet(t, '2026-02-02T06:00:00Z');
  await ok(owner.put('/api/trucks/1', { ...TRUCK, salary: '20000' }));
  assert.equal((await driver(owner)).balance, 15500_00);

  await ok(owner.post('/api/trucks', { ...TRUCK, name: 'Truck 3', registration: 'HR00T0003', salary: '' }));
  await ok(owner.post('/api/drivers', { name: 'Driver B', truckId: '3' }));
  await goTo(t, owner, '2026-03-02T06:00:00Z');
  const b = await driver(owner, 2);
  assert.deepEqual([b.balance, b.salary_missing], [0, true]);
  await ok(owner.put('/api/trucks/3', { ...TRUCK, name: 'Truck 3', registration: 'HR00T0003', salary: '28000' }));
  const later = await driver(owner, 2);
  assert.deepEqual([later.balance, later.salary_missing], [27000_00, false]); // 27 of February's 28 days
});

test('money sent to a driver is never an expense, and can be corrected or taken out', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: ENDED }));
  const before = await trip(owner), { id } = await ok(owner.post('/api/driver-money', SENT)), after = await trip(owner);
  assert.deepEqual([after.profit, after.spent, after.costs], [before.profit, before.spent, before.costs]);
  assert.deepEqual((await owner.get('/api/expenses')).json.expenses, []);
  await ok(owner.put(`/api/driver-money/${id}`, { ...SENT, amount: '14000' }));
  assert.equal((await driver(owner)).balance, -12500_00);
  await ok(owner.put(`/api/driver-money/${id}`, { ...SENT, amount: '0' }));
  assert.equal((await driver(owner)).balance, 1500_00);
  assert.equal((await owner.get(`/api/driver-money/${id}/history`)).json.length, 3);
});

test('wrong money to a driver is refused, and the same again is asked about', async t => {
  const owner = await fleet(t);
  for (const [change, message] of [[{ driverId: '' }, /driver/], [{ driverId: '9' }, /driver was not found/], [{ amount: '0' }, /amount/], [{ amount: '' }, /amount/], [{ sentOn: '2026-02-01' }, /future/]] as const)
    await refused(owner.post('/api/driver-money', { ...SENT, ...change }), message);
  await ok(owner.post('/api/driver-money', SENT));
  await ok(owner.post('/api/driver-money', { ...SENT, [await asked(owner.post('/api/driver-money', SENT), /₹15,000.*same one/)]: true }));
  assert.equal((await driver(owner)).balance, -30000_00);
});

test('driver money on a trip without a driver is shown apart, not lost', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/trips', { ...LOAD, driverId: '' }));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: ENDED }));
  await ok(owner.post('/api/receipts', { tripId: '1', amount: '6000', receivedBy: 'driver', receivedOn: '2026-01-11' }));
  const { nobody } = await ok(owner.get('/api/driver-balances'));
  assert.deepEqual(nobody.map((l: any) => [l.kind, l.trip_id]), [['bhatta', 1], ['freight', 1]]);
  await ok(owner.put('/api/trips/1', { ...LOAD, endedAt: ENDED, driverId: '1' }));
  assert.equal((await driver(owner)).balance, -4500_00);
});

test('correcting a trip\'s driver moves what that driver paid on the trip, and nothing else', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/drivers', { name: 'Driver B', truckId: '2' }));
  await ok(owner.post('/api/trips', { ...LOAD, driverId: '2' }));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: ENDED }));
  await ok(owner.post('/api/expenses', { diary: true, tripId: '1', amount: '500' }));
  await ok(owner.post('/api/refills', { truckId: '1', quantity: '60', pump: '5568', filledAt: '2026-01-06T09:00', paidBy: 'driver' }));
  await ok(owner.post('/api/expenses', { countsIn: 'truck', truckId: '1', what: 'Clutch repair', amount: '4000', paidBy: 'driver', driverId: '2', spentOn: '2026-01-06' }));
  assert.deepEqual([(await driver(owner)).balance, (await driver(owner, 2)).balance], [0, 11568_00]);
  await ok(owner.put('/api/trips/1', { ...LOAD, driverId: '1', endedAt: ENDED, bhatta: '1500' }));
  assert.deepEqual([(await driver(owner)).balance, (await driver(owner, 2)).balance], [7568_00, 4000_00]);
});

test('a truck corrected on the driver\'s first day does not pay that day twice', async t => {
  const owner = await fleet(t, '2026-01-31T06:00:00Z');
  const { id } = await ok(owner.post('/api/drivers', { name: 'Driver B', truckId: '2' }));
  assert.equal((await driver(owner, id)).balance, 1000_00);
  await ok(owner.post('/api/trucks', { ...TRUCK, name: 'Truck 3', registration: 'HR00T0003' }));
  await ok(owner.put(`/api/drivers/${id}`, { name: 'Driver B', truckId: '3' }));
  assert.equal((await driver(owner, id)).balance, 1000_00);
});

test('an unloaded trip without bhatta is counted as missing on its driver', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: ENDED, bhatta: '' }));
  assert.equal((await driver(owner)).bhatta_missing, 1);
  await ok(owner.put('/api/trips/1', { ...LOAD, endedAt: ENDED, bhatta: '0' }));
  assert.equal((await driver(owner)).bhatta_missing, 0);
});
