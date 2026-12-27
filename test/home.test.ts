import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { asked, loggedIn, ok, OWNER, refused, type Visitor } from './helpers.ts';
import { statement, toll, topUp } from './statement.ts';

const LOAD = { truckId: '1', from: 'Town A', to: 'Town B', source: 'Transporter' };
const YEAR = { belongs: '1', every: 'period', startsOn: '2026-01-01', endsOn: '2026-12-31' };
const INSURANCE = { ...YEAR, kind: 'insurance', amount: '60000' }, LOAN = { belongs: '1', kind: 'loan', amount: '28000', every: 'month', startsOn: '2026-01-01' };

async function goTo(t: TestContext, owner: Visitor, now: string) {
  t.mock.timers.setTime(Date.parse(now));
  await ok(owner.post('/api/login', OWNER));
}
/** Five trucks since December, and the monthly costs of truck 1 from the example in section 8 of the spec. It is now `now`. */
async function fleet(t: TestContext, now: string) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2025-12-15T04:00:00Z') });
  const owner = await loggedIn(t);
  for (const n of [1, 2, 3, 4, 5]) await ok(owner.post('/api/trucks', { name: `Truck ${n}`, registration: `HR00T000${n}`, fuel: 'CNG', fullTank: '100', ...(n === 1 && { salary: '15000' }) }));
  await ok(owner.post('/api/drivers', { name: 'Driver A', truckId: '1' }));
  await goTo(t, owner, now);
  await ok(owner.post('/api/costs', INSURANCE));
  await ok(owner.post('/api/costs', { ...YEAR, kind: 'permit', amount: '12000' }));
  await ok(owner.post('/api/costs', LOAN));
  await ok(owner.post('/api/costs', { ...LOAN, belongs: 'all', kind: 'other', what: 'Hosting', amount: '3850' }));
  return owner;
}
const home = (owner: Visitor, from?: string, to?: string) => ok(owner.get(`/api/home${from ? `?from=${from}&to=${to}` : ''}`));
const truck = (page: any, id = 1) => page.trucks.find((k: any) => k.id === id);
const amounts = (k: any) => k.lines.map((l: any) => [l.kind, l.amount / 100]);

/** One trip whose only cost is 8 kg of fuel at 93 rupees. */
async function trip(owner: Visitor, profit: number, startedAt: string, endedAt: string, odometer: string) {
  await ok(owner.post('/api/trips', { ...LOAD, freight: String(profit + 744), startedAt }));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt, odometer }));
}
async function january(t: TestContext) {
  const owner = await fleet(t, '2026-02-04T06:00:00Z');
  await ok(owner.put('/api/trucks/1/fuel-start', { at: '2025-12-29T08:00', odometer: '1000', full: 'on', price: '93', mileage: '8' }));
  await trip(owner, 17460, '2025-12-29T08:00', '2026-01-03T18:00', '1064');
  await trip(owner, 14200, '2026-01-03T18:00', '2026-01-09T18:00', '1128');
  await trip(owner, 19800, '2026-01-09T18:00', '2026-01-15T18:00', '1192');
  // Idle until the 18th: 32 km on 4 kg, and one toll.
  await ok(owner.post('/api/refills', { truckId: '1', quantity: '50', pump: '4650', odometer: '1224', filledAt: '2026-01-17T10:00' }));
  await trip(owner, 16540, '2026-01-18T08:00', '2026-01-25T18:00', '1288');
  await trip(owner, 20000, '2026-01-29T08:00', '2026-02-02T18:00', '1352');
  await ok(owner.post('/api/statements', { csv: statement(topUp('1', '20-12-2025 09:00:00', 100), toll({ at: '16-01-2026 10:00:00', id: '2', amount: 128 }), topUp('3', '16-01-2026 11:00:00', 100), topUp('4', '03-02-2026 09:00:00', 100)) }));
  await ok(owner.post('/api/expenses', { countsIn: 'truck', truckId: '1', what: 'Clutch repair', amount: '4000', paidBy: 'driver', spentOn: '2026-01-20' }));
  return owner;
}

test('the January example gives 13,730 rupees, line by line', async t => {
  const owner = await january(t), page = await home(owner, '2026-01-01', '2026-01-31'), k = truck(page);
  assert.equal(k.trip_profit, 68000_00);
  assert.deepEqual(k.trips.map((x: any) => x.profit / 100), [17460, 14200, 19800, 16540]);
  assert.deepEqual(amounts(k), [['idle', 500], ['expense', 4000], ['cost', 5000], ['cost', 1000], ['cost', 28000], ['salary', 15000], ['shared', 770]]);
  assert.deepEqual([k.lines[0].fuel, k.lines[0].tolls], [372_00, 128_00]);
  assert.equal(k.profit, 13730_00);
  // The other four trucks carry only their share of the shared costs.
  assert.equal(page.profit, 13730_00 - 4 * 770_00);
  assert.equal(page.trips_done, 4);
});

test('a trip crossing month-end counts in full in the month it unloads', async t => {
  const owner = await january(t);
  assert.deepEqual(truck(await home(owner, '2025-12-01', '2025-12-31')).trips, []);
  const february = truck(await home(owner));
  assert.deepEqual(february.trips.map((x: any) => x.profit / 100), [20000]);
});

test('by 15 January the built-up costs are 24,082 of 49,770 rupees, and a truck without trips shows them as a loss', async t => {
  const owner = await fleet(t, '2026-01-15T06:00:00Z'), page = await home(owner), k = truck(page);
  assert.deepEqual([page.from, page.to], ['2026-01-01', '2026-01-15']);
  assert.equal(Math.round(k.month.so_far / 100), 24082);
  assert.equal(k.month.full, 49770_00);
  assert.equal(k.profit, -k.month.so_far);
  // On the last day, when the salary is added, nothing jumps.
  await goTo(t, owner, '2026-01-31T06:00:00Z');
  assert.equal(truck(await home(owner)).profit, -49770_00);
  await goTo(t, owner, '2026-02-04T06:00:00Z');
  assert.equal(truck(await home(owner, '2026-01-01', '2026-01-31')).profit, -49770_00);
});

test('a cost can be corrected or deleted, keeps its history, and the same again is asked about', async t => {
  const owner = await fleet(t, '2026-02-04T06:00:00Z'), profit = async () => truck(await home(owner, '2026-01-01', '2026-01-31')).profit;
  const key = await asked(owner.post('/api/costs', INSURANCE), /Insurance of ₹60,000 is already saved/);
  await ok(owner.put('/api/costs/1', { ...INSURANCE, amount: '72000', reason: 'Wrong amount' }));
  assert.equal(await profit(), -49770_00 - 1000_00);
  const { costs } = await ok(owner.get('/api/expenses')), insurance = costs.find((c: any) => c.id === 1);
  assert.deepEqual([insurance.name, insurance.per_month], ['Insurance', 6000_00]);
  assert.deepEqual((await owner.get('/api/costs/1/history')).json[0].old_values, { amount: 60000_00 });
  await refused(owner.put('/api/costs/1', { ...INSURANCE, version: insurance.version - 1 }), /has changed/);
  await ok(owner.delete('/api/costs/1'));
  assert.equal(await profit(), -44770_00);
  await ok(owner.post('/api/costs', { ...INSURANCE, [key]: true }));
  // Cancelled at the end of June, 12,000 comes back: the months that are left cost 2,000 less.
  await ok(owner.post('/api/costs', { ...INSURANCE, kind: 'refund', amount: '12000', startsOn: '2026-07-01' }));
  assert.equal(await profit(), -49770_00);
});

test('a cost that cannot be right is refused with a plain reason', async t => {
  const owner = await fleet(t, '2026-02-04T06:00:00Z'), add = (change: object) => owner.post('/api/costs', { ...INSURANCE, ...change });
  await refused(add({ belongs: '' }), /Choose the truck/);
  await refused(add({ belongs: '9' }), /truck was not found/);
  await refused(add({ kind: 'salary' }), /Choose what it is/);
  await refused(add({ kind: 'other', what: ' ' }), /what it is for/);
  await refused(add({ amount: '0' }), /more than ₹0/);
  await refused(add({ every: '' }), /every month, or a period/);
  await refused(add({ endsOn: '' }), /date it ends/);
  await refused(add({ endsOn: '2025-12-31' }), /cannot end before/);
  await refused(owner.get('/api/home?from=2026-02-03&to=2026-02-01'), /cannot be before/);
  await refused(owner.get('/api/home?from=2026-02-03&to=2026-02-28'), /future/);
});

test('a month is final once it has ended, its trips are closed and its tolls uploaded', async t => {
  const owner = await fleet(t, '2026-01-31T06:00:00Z'), final = async () => (await home(owner, '2026-01-01', '2026-01-31')).final;
  const upload = (id: string, last: string) => ok(owner.post('/api/statements', { csv: statement(topUp(`${id}1`, '01-01-2026 09:00:00', 100), topUp(`${id}2`, last, 100)) }));
  await ok(owner.post('/api/trips', { ...LOAD, freight: '20000', startedAt: '2026-01-10T08:00' }));
  assert.equal(await final(), false);
  await goTo(t, owner, '2026-02-04T06:00:00Z');
  assert.equal(await final(), false);
  await upload('a', '03-02-2026 09:00:00');
  assert.equal(await final(), true); // the first entry came during the first day, and the running trip belongs to a later month
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: '2026-01-31T20:00' }));
  assert.equal(await final(), false);
});

test('a cancelled trip whose fuel is not known keeps the month provisional', async t => {
  const owner = await fleet(t, '2026-02-04T06:00:00Z');
  await ok(owner.post('/api/statements', { csv: statement(topUp('1', '01-01-2026 09:00:00', 100), topUp('2', '03-02-2026 09:00:00', 100)) }));
  await ok(owner.post('/api/trips', { ...LOAD, freight: '20000', startedAt: '2026-01-10T08:00' }));
  await ok(owner.post('/api/trips/1/cancel', { endedAt: '2026-01-11T08:00', place: 'Town C', compensation: '1000' }));
  assert.equal((await home(owner, '2026-01-01', '2026-01-31')).final, false);
});

test('a closed trip corrected in a later month shows when it changed and the old profit', async t => {
  const owner = await fleet(t, '2026-01-20T06:00:00Z'), shown = async () => truck(await home(owner, '2026-01-01', '2026-01-31')).trips[0];
  await ok(owner.put('/api/trucks/1/fuel-start', { at: '2026-01-05T08:00', odometer: '1000', full: 'on', price: '93', mileage: '8' }));
  await trip(owner, 17460, '2026-01-05T08:00', '2026-01-07T18:00', '1064');
  await ok(owner.put('/api/trips/1', { ...LOAD, freight: '18204', startedAt: '2026-01-05T08:00', endedAt: '2026-01-07T18:00', odometer: '1064', bhatta: '0' }));
  await ok(owner.post('/api/expenses', { diary: true, tripId: '1', amount: '60', spentOn: '2026-01-07' }));
  await ok(owner.post('/api/statements', { csv: statement(topUp('1', '04-01-2026 09:00:00', 100), topUp('2', '10-01-2026 09:00:00', 100)) }));
  await ok(owner.post('/api/receipts', { tripId: '1', amount: '18204', receivedBy: 'bank', receivedOn: '2026-01-09' }));
  await ok(owner.post('/api/trips/1/close'));
  const line = { tripId: '1', kind: 'deduction', reason: 'Late unloading' };
  await ok(owner.post('/api/lines', { ...line, amount: '100' }));
  assert.equal((await home(owner, '2026-01-01', '2026-01-20')).trucks[0].trips[0].changed, null);
  await goTo(t, owner, '2026-02-10T06:00:00Z');
  await ok(owner.post('/api/lines', { ...line, amount: '1000' }));
  assert.deepEqual([(await shown()).profit, (await shown()).changed], [16300_00, { on: '2026-02-10', was: 17300_00 }]);
});

test('Home is marked as being checked until the first full month is over', async t => {
  const owner = await fleet(t, '2026-01-05T06:00:00Z'), checking = async () => (await home(owner)).checking;
  assert.equal(await checking(), false);
  await ok(owner.post('/api/trips', { ...LOAD, freight: '20000', startedAt: '2026-01-05T08:00' }));
  await goTo(t, owner, '2026-02-28T06:00:00Z');
  assert.equal(await checking(), true);
  await goTo(t, owner, '2026-03-01T06:00:00Z');
  assert.equal(await checking(), false);
});

const split = ({ freight, ...rest }: any) => [freight, rest.fuel, rest.tolls, rest.trip, rest.loans, rest.salaries, rest.repairs, rest.other].map((n: number) => n / 100);
test('the profit is split into freight and seven kinds of expense, which add up to it', async t => {
  const owner = await january(t), page = await home(owner, '2026-01-01', '2026-01-31');
  // Freight of four trips with 744 of fuel each. Then idle fuel 372, idle toll 128, and insurance 5,000, permit 1,000 and hosting 3,850 under Other.
  assert.deepEqual(split(page.split), [68000 + 4 * 744, 4 * 744 + 372, 128, 0, 28000, 15000, 4000, 9850]);
  assert.equal(page.split.freight - ['fuel', 'tolls', 'trip', 'loans', 'salaries', 'repairs', 'other'].reduce((all, k) => all + page.split[k], 0), page.profit);
  assert.equal(truck(page).freight, 70976_00);
  await ok(owner.post('/api/expenses', { countsIn: 'trip', tripId: '1', what: 'Parking', amount: '300', paidBy: 'business', spentOn: '2026-01-02' }));
  assert.equal((await home(owner, '2026-01-01', '2026-01-31')).split.trip, 300_00);
});

test('this month is compared with the same days of the month before, and the last 7 days with the 7 before them', async t => {
  const owner = await january(t), before = async (compare: string, from: string, to: string) => (await ok(owner.get(`/api/home?${new URLSearchParams({ from, to, compare })}`))).before;
  const same = await before('month', '2026-02-01', '2026-02-04');
  assert.deepEqual([same.from, same.to], ['2026-01-01', '2026-01-04']);
  assert.equal(same.split.freight, 18204_00);
  assert.equal(same.profit, (await home(owner, '2026-01-01', '2026-01-04')).profit);
  await goTo(t, owner, '2026-03-02T06:00:00Z');
  // On its last day, a month is compared with a whole month, however long each is.
  const days = async (...asked: Parameters<typeof before>) => { const { from, to } = await before(...asked); return [from, to]; };
  assert.deepEqual(await days('month', '2026-02-01', '2026-02-28'), ['2026-01-01', '2026-01-31']);
  assert.deepEqual(await days('week', '2026-02-10', '2026-02-16'), ['2026-02-03', '2026-02-09']);
  assert.deepEqual(await days('week', '2026-02-01', '2026-02-07'), ['2026-01-25', '2026-01-31']); // not taken for the start of a month
  // Last month and dates of the owner's own are not compared.
  for (const other of ['last', '']) assert.equal(await before(other, '2026-02-01', '2026-02-28'), null);
  // The first trip began on 29 December, so December was never recorded in full.
  assert.equal(await before('month', '2026-01-01', '2026-01-31'), null);
});

test('money due says how much of it is overdue', async t => {
  const owner = await january(t);
  await ok(owner.put('/api/trips/1', { ...LOAD, freight: '18204', startedAt: '2025-12-29T08:00', endedAt: '2026-01-03T18:00', odometer: '1064', dueTerms: '2026-01-20' }));
  const page = await home(owner);
  assert.equal(page.overdue, 18204_00);
  assert.ok(page.due > page.overdue);
});

test('monthly costs and salaries of the chosen dates are given with the expenses', async t => {
  const owner = await fleet(t, '2026-02-04T06:00:00Z'), { within } = await ok(owner.get('/api/expenses?from=2026-01-01&to=2026-01-31'));
  assert.deepEqual([within.from, within.to, within.costs], ['2026-01-01', '2026-01-31', { 1: 5000_00, 2: 1000_00, 3: 28000_00, 4: 3850_00 }]);
  assert.deepEqual(within.salaries.map((s: any) => [s.truck_id, s.driver, s.amount]), [[1, 'Driver A', 15000_00]]);
});
