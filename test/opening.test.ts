import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { asked, listed, loggedIn, ok, OWNER, refused, type Visitor } from './helpers.ts';
import { closedExample } from './example.ts';
import { calculate, readBook } from './read-xlsx.ts';
import { statement, toll, topUp } from './statement.ts';

const LOAD = { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000', feeKept: 'on' };
const START = { at: '2026-01-03T18:00', odometer: '1000', quantity: '54', price: '93', mileage: '8' };

/** One truck and driver in a business that starts on 1 January 2026. The truck unloads its old trip on 3 January. */
async function started(t: TestContext, options?: Parameters<typeof loggedIn>[1]) {
  const owner = await loggedIn(t, options);
  await ok(owner.post('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '90' }));
  await ok(owner.post('/api/drivers', { name: 'Driver A', truckId: '1' }));
  await ok(owner.put('/api/opening', { startsOn: '2026-01-01', fastagBalance: '5000' }));
  return owner;
}
const trips = async (owner: Visitor) => (await ok(owner.get('/api/trips'))).trips;

test('the start is the 1st of a month, and nothing from before it can be entered', async t => {
  const owner = await started(t);
  await refused(owner.put('/api/opening', { startsOn: '2026-01-05' }), /1st of a month/);
  await refused(owner.put('/api/opening', { startsOn: '' }), /start date/);
  const early = /Records begin on 1 Jan/;
  await refused(owner.post('/api/trips', { ...LOAD, startedAt: '2025-12-30T08:00' }), early);
  await refused(owner.post('/api/expenses', { countsIn: 'other', what: 'Printer', amount: '900', paidBy: 'business', spentOn: '2025-12-31' }), early);
  await refused(owner.post('/api/refills', { truckId: '1', quantity: '40', pump: '3720', filledAt: '2025-12-31T23:59' }), early);
  await refused(owner.post('/api/driver-money', { driverId: '1', amount: '500', sentOn: '2025-12-31' }), early);
  await refused(owner.put('/api/trucks/1/fuel-start', { ...START, at: '2025-12-31T18:00' }), early);
  await ok(owner.post('/api/refills', { truckId: '1', quantity: '40', pump: '3720', filledAt: '2026-01-01T00:00' }));
});

test('the start date cannot move past what is already entered', async t => {
  const owner = await started(t);
  await ok(owner.post('/api/trips', { ...LOAD, startedAt: '2026-01-05T08:00' }));
  await ok(owner.post('/api/expenses', { countsIn: 'other', what: 'Printer', amount: '900', paidBy: 'business', spentOn: '2026-01-06' }));
  await refused(owner.put('/api/opening', { startsOn: '2026-02-01' }), /1 trip and 1 expense are from before 1 Feb 2026/);
  await ok(owner.put('/api/opening', { startsOn: '2025-12-01' }));
  assert.equal((await ok(owner.get('/api/opening'))).starts_on, '2025-12-01');
});

test('a truck begins at its first unloading: no older trip, and its first trip runs from there', async t => {
  const owner = await started(t);
  await ok(owner.put('/api/trucks/1/fuel-start', START));
  await refused(owner.post('/api/trips', { ...LOAD, startedAt: '2026-01-02T08:00' }), /Truck 1's records begin on 3 Jan, 6:00 pm/);
  await ok(owner.post('/api/trips', LOAD));
  assert.equal((await trips(owner))[0].started_at, '2026-01-03T12:30:00.000Z');
  await refused(owner.put('/api/trucks/1/fuel-start', { ...START, at: '2026-01-04T18:00' }), /Town A to Town B began before this/);
});

/** One top-up and tolls on 28 December, 2 January (the old trip), 4 January (the first trip here) and 12 January. */
const STATEMENT = statement(
  topUp('1', '27-12-2025 09:00:00', 1000), toll({ at: '28-12-2025 10:00:00', id: '2', amount: 700 }), toll({ at: '02-01-2026 10:00:00', id: '3', amount: 300 }),
  topUp('4', '03-01-2026 09:00:00', 2000), toll({ at: '03-01-2026 17:55:00', id: '5', amount: 90 }), toll({ at: '04-01-2026 10:00:00', id: '6', amount: 450 }), topUp('7', '20-01-2026 09:00:00', 1000));

test('tolls from before a truck\'s start lower the FASTag balance, but no trip and no profit', async t => {
  const owner = await started(t);
  await ok(owner.post('/api/statements', { csv: STATEMENT })); // uploaded before the truck's own start is known
  await ok(owner.put('/api/trucks/1/fuel-start', START));
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: '2026-01-06T18:00', odometer: '1320', bhatta: '0' }));
  assert.equal((await trips(owner))[0].tolls, 450_00);

  const tolls = await ok(owner.get('/api/trucks/1/tolls'));
  assert.deepEqual(tolls.map((x: any) => [x.cost / 100, x.trip_id, x.before_start, x.to_check]), [[450, 1, false, null], [90, null, true, null], [300, null, true, null], [700, null, true, null]]);
  const old = tolls[1];
  await refused(owner.post('/api/tolls/place', { ids: [old.id], place: '1' }), /before Truck 1's records begin/);
  const page = await ok(owner.get('/api/fastag'));
  assert.deepEqual(page.questions, []);
  assert.equal(page.balance, (5000 + 3000 - 300 - 90 - 450) * 100); // 5,000 on 1 January already holds December
  const home = await ok(owner.get('/api/home?from=2026-01-01&to=2026-01-31'));
  assert.equal(home.trucks[0].lines.find((l: any) => l.kind === 'idle')?.tolls ?? 0, 0);

  // Moving the start moves the tolls with it.
  await ok(owner.put('/api/trucks/1/fuel-start', { ...START, at: '2026-01-02T08:00' }));
  await ok(owner.put('/api/trips/1', { ...LOAD, startedAt: '2026-01-02T08:00', endedAt: '2026-01-06T18:00', odometer: '1320', bhatta: '0' }));
  assert.equal((await trips(owner))[0].tolls, 840_00);
  await ok(owner.put('/api/trips/1', { ...LOAD, startedAt: '2026-01-03T18:00', endedAt: '2026-01-06T18:00', odometer: '1320', bhatta: '0' }));
  await ok(owner.put('/api/trucks/1/fuel-start', START));
  assert.equal((await trips(owner))[0].tolls, 450_00);
});

test('a driver begins with the balance entered, and earns salary from the start date', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2025-12-20T04:00:00Z') });
  const owner = await loggedIn(t);
  await ok(owner.post('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', salary: '15500' }));
  await ok(owner.post('/api/drivers', { name: 'Driver A', truckId: '1' }));
  t.mock.timers.setTime(Date.parse('2026-01-04T06:00:00Z'));
  await ok(owner.post('/api/login', { username: 'owner', password: 'made-up pass' }));
  const driver = async () => (await ok(owner.get('/api/driver-balances'))).drivers[0];
  assert.equal((await driver()).balance, 6000_00); // 12 days of December
  await refused(owner.put('/api/drivers/1/opening', { amount: '3000', side: 'owed' }), /start date first/);

  await ok(owner.put('/api/opening', { startsOn: '2026-01-01' }));
  assert.equal((await driver()).balance, 0); // December is older than the records
  await refused(owner.put('/api/drivers/1/opening', { amount: '', side: 'owed' }), /Use 0/);
  await refused(owner.put('/api/drivers/1/opening', { amount: '3000' }), /who owes/);
  await ok(owner.post('/api/driver-money', { driverId: '1', amount: '2000', sentOn: '2026-01-02' }));
  await ok(owner.put('/api/drivers/1/opening', { amount: '3000', side: 'holds', asOf: '2026-01-04' }));
  assert.equal((await driver()).balance, -3000_00); // the 2,000 is already in it
  await ok(owner.post('/api/driver-money', { driverId: '1', amount: '500', sentOn: '2026-01-04' }));
  const { lines, balance } = await driver();
  assert.deepEqual([lines.map((l: any) => l.kind), balance], [['sent', 'opening', 'sent'], -3500_00]);
  const version = (await ok(owner.get('/api/opening'))).drivers[0].version;
  await ok(owner.put('/api/drivers/1/opening', { amount: '1000', side: 'owed', asOf: '2026-01-04', version }));
  assert.equal((await driver()).balance, 500_00);
  await refused(owner.put('/api/drivers/1/opening', { amount: '1', side: 'owed', version }), /has changed/);

  t.mock.timers.setTime(Date.parse('2026-01-31T06:00:00Z'));
  await ok(owner.post('/api/login', { username: 'owner', password: 'made-up pass' }));
  assert.equal((await driver()).balance, 500_00 + 15500_00);
});

/** The bank's money in minus out must equal the profit with every step, to the paisa. */
async function cash(owner: Visitor, from: string, to: string) {
  const page = await ok(owner.get(`/api/cash?from=${from}&to=${to}`)), home = await ok(owner.get(`/api/home?from=${from}&to=${to}`));
  assert.equal(page.profit, home.profit);
  assert.equal(page.profit + page.steps.reduce((sum: number, s: any) => sum + s.amount, 0), page.money_in - page.money_out, `${from} to ${to}: ${JSON.stringify(page, null, 1)}`);
  return { ...page, step: (name: string) => page.steps.find((s: any) => s.name === name)?.amount };
}
const FREIGHT = { kind: 'freight', source: 'FR8', what: 'Town X to Town Y', amount: '12000', dueOn: '2026-01-10' }, BILL = { kind: 'bill', what: 'Tyre shop', amount: '8000' };

test('old freight and old bills are cash, never profit', async t => {
  const owner = await started(t);
  await ok(owner.post('/api/old-money', FREIGHT));
  await ok(owner.post('/api/old-money', BILL));
  const before = await ok(owner.get('/api/home?from=2026-01-01&to=2026-01-31'));
  assert.deepEqual([before.profit, before.due], [0, 12000_00]);
  assert.ok(before.review.some((i: any) => i.group === 3 && /Town X to Town Y: ₹12,000 overdue/.test(i.text)));

  await ok(owner.post('/api/old-payments', { oldMoneyId: '1', amount: '7000', by: 'bank', paidOn: '2026-01-12' }));
  await ok(owner.post('/api/old-payments', { oldMoneyId: '1', amount: '3000', by: 'driver', driverId: '1', paidOn: '2026-01-13' }));
  await ok(owner.post('/api/old-payments', { oldMoneyId: '2', amount: '5000', by: 'bank', paidOn: '2026-01-14' }));
  await ok(owner.post('/api/old-payments', { oldMoneyId: '2', amount: '1000', by: 'driver', driverId: '1', paidOn: '2026-01-15' }));
  await refused(owner.post('/api/old-payments', { oldMoneyId: '1', amount: '2000.01', by: 'bank', paidOn: '2026-01-16' }), /Only ₹2,000 is left/);
  await refused(owner.post('/api/old-payments', { oldMoneyId: '1', amount: '1', by: 'bank', paidOn: '2025-12-31' }), /Records begin/);
  await refused(owner.post('/api/old-payments', { oldMoneyId: '1', amount: '1', by: 'driver', driverId: '', paidOn: '2026-01-16' }), /which driver/);
  assert.equal(await asked(owner.post('/api/old-payments', { oldMoneyId: '2', amount: '1000', by: 'bank', paidOn: '2026-01-15' }), /already saved/), 'notSame');
  await refused(owner.post('/api/old-money/1/write-off', {}), /reason/);
  await ok(owner.post('/api/old-money/1/write-off', { why: 'Wet bags' }));

  const january = await cash(owner, '2026-01-01', '2026-01-31');
  assert.deepEqual([january.profit, january.money_in, january.money_out, january.step('Old freight received'), january.step('Old bills paid')], [0, 7000_00, 5000_00, 10000_00, -6000_00]);
  assert.equal((await ok(owner.get('/api/driver-balances'))).drivers[0].balance, -2000_00); // collected 3,000 and paid 1,000
  assert.equal((await ok(owner.get('/api/home'))).due, 0);
  const [load] = (await ok(owner.get('/api/trips'))).old, [bill] = (await ok(owner.get('/api/expenses'))).old;
  assert.deepEqual([load.name, load.left, bill.name, bill.left, bill.payments.length], ['Town X to Town Y', 0, 'Tyre shop', 2000_00, 2]);
});

test('wrong old money is refused or corrected, and a deleted load comes back with what was received', async t => {
  const owner = await loggedIn(t);
  await refused(owner.post('/api/old-money', FREIGHT), /start date first/);
  await ok(owner.put('/api/opening', { startsOn: '2026-01-01' }));
  await refused(owner.post('/api/old-money', { ...FREIGHT, source: '' }), /FR8, Raaho or Transporter/);
  await refused(owner.post('/api/old-money', { ...FREIGHT, amount: '0' }), /more than ₹0/);
  await refused(owner.post('/api/old-money', { ...BILL, what: '' }), /what the bill is for/);
  await ok(owner.post('/api/old-money', { ...FREIGHT, what: '' }));
  await ok(owner.post('/api/old-payments', { oldMoneyId: '1', amount: '7000', by: 'bank', paidOn: '2026-01-12' }));
  const load = async () => (await ok(owner.get('/api/trips'))).old[0], { name, version } = await load();
  assert.equal(name, 'FR8');
  await refused(owner.put('/api/old-money/1', { ...FREIGHT, amount: '6000', version }), /₹7,000 has already come/);
  await ok(owner.put('/api/old-money/1', { ...FREIGHT, amount: '9000', version }));
  await refused(owner.put('/api/old-money/1', { ...FREIGHT, amount: '9500', version }), /has changed/);
  await ok(owner.put('/api/old-payments/1', { amount: '8000', by: 'bank', paidOn: '2026-01-12' }));
  assert.equal((await load()).left, 1000_00);

  await ok(owner.delete('/api/old-money/1'));
  assert.equal(await load(), undefined);
  assert.equal((await cash(owner, '2026-01-01', '2026-01-31')).money_in, 0);
  const [item] = (await ok(owner.get('/api/bin'))).items;
  assert.deepEqual([item.title, item.more], ['Old freight: Town X to Town Y', 1]);
  await ok(owner.post(`/api/bin/${item.id}/restore`));
  assert.equal((await load()).left, 1000_00);
});

test('the first month is labelled, and nothing before the start counts', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-31T06:00:00Z') });
  const owner = await started(t), home = (from: string, to: string) => ok(owner.get(`/api/home?from=${from}&to=${to}`));
  // Paid in October, so only its monthly share counts from January.
  await ok(owner.post('/api/costs', { belongs: '1', kind: 'insurance', amount: '60000', every: 'period', startsOn: '2025-06-01', endsOn: '2026-05-31' }));
  await ok(owner.post('/api/statements', { csv: STATEMENT }));
  await ok(owner.put('/api/trucks/1/fuel-start', START));
  await ok(owner.put('/api/drivers/1/opening', { amount: '3000', side: 'owed' }));
  await ok(owner.post('/api/refills', { truckId: '1', quantity: '20', pump: '1860', filledAt: '2026-01-02T10:00' })); // on the old trip
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: '2026-01-06T18:00', odometer: '1320', bhatta: '1500' }));

  const january = await home('2026-01-01', '2026-01-31');
  assert.deepEqual([january.first_month, january.from], [true, '2026-01-01']);
  assert.equal(january.trucks[0].lines.find((l: any) => l.kind === 'cost').amount, 5000_00);
  const december = await home('2025-12-01', '2025-12-31');
  assert.deepEqual([december.profit, december.trucks[0].lines, december.first_month], [0, [], false]);
  const both = await home('2025-12-01', '2026-01-31');
  assert.deepEqual([both.from, both.profit], ['2026-01-01', january.profit]);
  for (const [from, to] of [['2026-01-01', '2026-01-31'], ['2025-12-01', '2025-12-31'], ['2025-12-15', '2026-01-05'], ['2026-01-02', '2026-01-02'], ['2026-01-03', '2026-01-10']] as const) await cash(owner, from, to);
  const page = await cash(owner, '2026-01-01', '2026-01-10');
  assert.deepEqual([page.step('Tolls from before the trucks started'), page.step('Fuel for trips before the start')], [-390_00, -1860_00]);

  t.mock.timers.setTime(Date.parse('2026-02-10T06:00:00Z'));
  await ok(owner.post('/api/login', { username: 'owner', password: 'made-up pass' }));
  assert.deepEqual(await home('2026-02-01', '2026-02-10').then(p => [p.first_month, p.checking]), [false, true]);
  t.mock.timers.setTime(Date.parse('2026-03-02T06:00:00Z'));
  assert.deepEqual(await home('2026-03-01', '2026-03-02').then(p => [p.first_month, p.checking]), [false, true]);
  assert.equal((await home('2026-01-01', '2026-01-31')).first_month, true);
});

const review = async (owner: Visitor) => (await ok(owner.get('/api/home'))).review as { text: string; fix: { href: string } }[];
test('a wrong starting fuel is put right there, and the first trips keep theirs', async t => {
  const owner = await started(t);
  assert.ok((await review(owner)).some(i => i.text === 'Starting fuel and odometer missing.'));
  await ok(owner.put('/api/trucks/1/fuel-start', START));
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: '2026-01-06T18:00', odometer: '1320', bhatta: '0' }));
  await ok(owner.post('/api/refills', { truckId: '1', quantity: '60', pump: '5580', full: 'on', odometer: '1320', filledAt: '2026-01-06T20:00' }));
  const item = (await review(owner)).find(i => /Starting fuel/.test(i.text))!;
  assert.deepEqual([item.text, item.fix.href], ['Starting fuel looks like 70 kg, not 54 kg.', '/trips?start=1&fuel=70']);
  const fuel = async () => { const [x] = await trips(owner); return [x.fuel_milli, x.fuel_cost]; };
  assert.deepEqual(await fuel(), [40_000, 3720_00]);
  await ok(owner.put('/api/trucks/1/fuel-start', { ...START, quantity: '70' }));
  assert.deepEqual(await fuel(), [40_000, 3720_00]);
  assert.equal((await review(owner)).some(i => /Starting fuel/.test(i.text)), false);
});

test('starting figures from before a new start date are asked for again', async t => {
  const owner = await started(t);
  await ok(owner.put('/api/trucks/1/fuel-start', START));
  await ok(owner.put('/api/opening', { startsOn: '2026-02-01' }));
  assert.ok((await review(owner)).some(i => i.text === 'Starting fuel and odometer are from before 1 Feb 2026.'));
  assert.equal((await ok(owner.get('/api/opening'))).trucks[0].entered, false);
});

test('starting figures change freely until a trip closes, and then need a reason', async t => {
  const owner = await closedExample(t); // truck 1, from 5 January
  await ok(owner.post('/api/trucks', { name: 'Truck 2', registration: 'HR00T0002', fuel: 'CNG', fullTank: '90' }));
  await ok(owner.put('/api/opening', { startsOn: '2026-01-01', fastagBalance: '100' }));
  await ok(owner.put('/api/drivers/1/opening', { amount: '10', side: 'owed' }));
  await ok(owner.post('/api/old-money', BILL));
  await ok(owner.put('/api/trucks/2/fuel-start', START));
  await ok(owner.put('/api/trucks/2/fuel-start', { ...START, quantity: '60' })); // truck 2 has closed nothing

  for (const [path, body] of [['opening', { startsOn: '2026-01-01', fastagBalance: '200' }], ['drivers/1/opening', { amount: '20', side: 'owed' }], ['old-money/1', { ...BILL, amount: '9000' }],
    ['trucks/1/fuel-start', { at: '2026-01-05T08:00', odometer: '1000', full: 'on', quantity: '95', price: '92.75', mileage: '8' }]] as const) {
    assert.deepEqual(await listed(owner.put(`/api/${path}`, body)), [], path);
    await ok(owner.put(`/api/${path}`, { ...body, reason: 'Read it again' }));
  }
  assert.deepEqual(await listed(owner.delete('/api/old-money/1')), []);
  assert.equal((await ok(owner.get('/api/opening/history')))[0].reason, 'Read it again');
});

test('the Excel file holds the starting figures and still matches', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-31T06:00:00Z') });
  const owner = await started(t);
  await ok(owner.post('/api/old-money', FREIGHT));
  await ok(owner.post('/api/old-money', BILL));
  await ok(owner.put('/api/drivers/1/opening', { amount: '3000', side: 'owed' }));
  await ok(owner.post('/api/old-payments', { oldMoneyId: '1', amount: '7000', by: 'bank', paidOn: '2026-01-12' }));
  await ok(owner.post('/api/old-payments', { oldMoneyId: '2', amount: '1000', by: 'driver', driverId: '1', paidOn: '2026-01-15' }));
  const { bytes } = await owner.file('/api/report?from=2026-01-01&to=2026-01-31'), book = readBook(bytes), sheet = book.get('Cash and money due')!;
  const row = (name: string) => sheet.rows[sheet.find(name) - 1]!;
  assert.deepEqual(row('Town X to Town Y').slice(1, 5), [5000, 46032, '21 days overdue', 'FR8']);
  assert.equal(calculate(book, 'Cash and money due', `B${sheet.find('Total still due')}`), 5000);
  assert.deepEqual(row('Driver A').slice(1), [3000, 0, 0, 1000, 0, 0, 4000]);
  assert.equal(calculate(book, 'Cash and money due', `H${sheet.find('Driver A')}`), 4000);
  assert.equal(calculate(book, 'Cash and money due', `C${sheet.find('Money in minus money out')}`), 'Matches');
  assert.ok(book.get('Profit and loss')!.rows.some(r => r?.[0] === 'First month, incomplete'));
});

test('a start date is refused while a trip began before its truck\'s starting fuel', async t => {
  const owner = await loggedIn(t);
  await ok(owner.post('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '90' }));
  await ok(owner.post('/api/trips', { ...LOAD, startedAt: '2026-01-03T18:00' }));
  await ok(owner.put('/api/trucks/1/fuel-start', { ...START, at: '2026-01-05T08:00' }));
  await refused(owner.put('/api/opening', { startsOn: '2026-01-01' }), /Town A to Town B began before Truck 1's starting fuel/);
  await ok(owner.put('/api/trucks/1/fuel-start', START));
  await ok(owner.put('/api/opening', { startsOn: '2026-01-01' }));
});

test('the start can slip to a later month, and driver balances are then asked for again', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-20T06:00:00Z') });
  const owner = await started(t), driver = async () => (await ok(owner.get('/api/opening'))).drivers[0];
  await ok(owner.put('/api/drivers/1/opening', { amount: '3000', side: 'owed' }));
  assert.equal((await driver()).entered, true);
  await ok(owner.put('/api/opening', { startsOn: '2026-02-01' }));
  assert.equal((await driver()).entered, false);
  t.mock.timers.setTime(Date.parse('2026-02-02T06:00:00Z'));
  await ok(owner.post('/api/login', { username: 'owner', password: 'made-up pass' }));
  await ok(owner.put('/api/drivers/1/opening', { amount: '4000', side: 'owed' }));
  assert.deepEqual(await driver().then(d => [d.entered, d.as_of, d.owed]), [true, '2026-02-01', 4000_00]);
});

test('a driver hired in the first month earns only from then, and a late balance still gives the full month', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2025-12-20T04:00:00Z') });
  const owner = await loggedIn(t), at = async (time: string) => { t.mock.timers.setTime(Date.parse(time)); await ok(owner.post('/api/login', { username: 'owner', password: 'made-up pass' })); };
  for (const n of [1, 2]) await ok(owner.post('/api/trucks', { name: `Truck ${n}`, registration: `HR00T000${n}`, fuel: 'CNG', salary: '31000' }));
  await ok(owner.post('/api/drivers', { name: 'Driver A', truckId: '1' }));
  await at('2026-01-10T06:00:00Z');
  await ok(owner.put('/api/opening', { startsOn: '2026-01-01' }));
  await ok(owner.post('/api/drivers', { name: 'Driver C', truckId: '2' })); // there from the start, typed in late
  await at('2026-01-20T06:00:00Z');
  await ok(owner.put('/api/drivers/1', { name: 'Driver A', truckId: '' }));
  await ok(owner.post('/api/drivers', { name: 'Driver B', truckId: '1' }));
  await ok(owner.put('/api/drivers/3/opening', { amount: '0' }));
  await at('2026-02-01T06:00:00Z');
  const balances = async () => new Map((await ok(owner.get('/api/driver-balances'))).drivers.map((d: any) => [d.name, d.balance]));
  assert.equal((await balances()).get('Driver C'), 22000_00);
  await ok(owner.put('/api/drivers/2/opening', { amount: '0' }));
  const all = await balances();
  assert.equal(all.get('Driver C'), 31000_00);
  assert.deepEqual([all.get('Driver A'), all.get('Driver B')], [20000_00, 12000_00]); // both are paid for the 20th, the day they changed over
  // A driver who left the truck can still be given a balance.
  assert.ok((await ok(owner.get('/api/opening'))).drivers.some((d: any) => d.name === 'Driver A'));
});

test('a salary changed by hand survives moving the start date forward and back', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2025-12-01T04:00:00Z') });
  const owner = await loggedIn(t);
  await ok(owner.post('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', salary: '31000' }));
  await ok(owner.post('/api/drivers', { name: 'Driver A', truckId: '1' }));
  t.mock.timers.setTime(Date.parse('2026-01-04T06:00:00Z'));
  await ok(owner.post('/api/login', { username: 'owner', password: 'made-up pass' }));
  const driver = async () => (await ok(owner.get('/api/driver-balances'))).drivers[0];
  await ok(owner.put(`/api/salaries/${(await driver()).lines[0].id}`, { amount: '20000' }));
  await ok(owner.put('/api/opening', { startsOn: '2026-01-01' }));
  assert.equal((await driver()).balance, 0);
  await ok(owner.put('/api/opening', { startsOn: '2025-12-01' }));
  assert.equal((await driver()).balance, 20000_00);
});

test('a toll the bank took after the start lowers the FASTag balance, though the truck passed before', async t => {
  const owner = await started(t);
  await ok(owner.post('/api/statements', { csv: statement(toll({ at: '31-12-2025 22:00:00', processed: '02-01-2026 09:00:00', id: '1', amount: 700 }), toll({ at: '30-12-2025 22:00:00', id: '2', amount: 300 })) }));
  assert.equal((await ok(owner.get('/api/fastag'))).balance, 4300_00);
  await cash(owner, '2026-01-01', '2026-01-31');
});

test('money that was written off can still come', async t => {
  const owner = await started(t);
  await ok(owner.post('/api/old-money', FREIGHT));
  await ok(owner.post('/api/old-money/1/write-off', { why: 'Wet bags' }));
  await refused(owner.put('/api/old-money/1', { ...FREIGHT, writtenOff: '12001' }), /more than/);
  await ok(owner.put('/api/old-money/1', { ...FREIGHT, writtenOff: '0' }));
  const [load] = (await ok(owner.get('/api/trips'))).old;
  assert.deepEqual([load.left, load.write_off_reason], [12000_00, null]);
  await ok(owner.post('/api/old-payments', { oldMoneyId: '1', amount: '12000', by: 'bank', paidOn: '2026-01-12' }));
});

test('profit is marked as being checked until the owner says the first full month matches', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-02-28T06:00:00Z') });
  const owner = await closedExample(t), checking = async () => (await ok(owner.get('/api/home'))).checking, month = async () => (await ok(owner.get('/api/opening'))).full_month;
  const say = (matched: boolean) => owner.put('/api/opening/matched', { matched });
  await refused(say(true), /Choose the start date first/);
  await ok(owner.put('/api/opening', { startsOn: '2026-01-01' }));
  assert.deepEqual(await month(), { from: '2026-02-01', to: '2026-02-28', over: false, matched: false });
  await refused(say(true), /28 Feb 2026/);

  t.mock.timers.setTime(Date.parse('2026-03-20T06:00:00Z'));
  await ok(owner.post('/api/login', OWNER));
  assert.deepEqual([(await month()).over, await checking()], [true, true]);
  await ok(say(true)); // no trip changes, so nothing is asked although one is closed
  assert.deepEqual([(await month()).matched, await checking()], [true, false]);
  await ok(say(false));
  assert.equal(await checking(), true);
  const { version } = await ok(owner.get('/api/opening'));
  await ok(say(true));
  await refused(owner.put('/api/opening/matched', { matched: false, version }), /has changed/);
  // Another start has another first full month, which nobody has compared.
  await ok(owner.put('/api/opening', { startsOn: '2025-12-01', reason: 'Older records', closedOk: true, closedReason: 'Older records' }));
  assert.deepEqual([await month(), await checking()], [{ from: '2026-01-01', to: '2026-01-31', over: true, matched: false }, true]);
});
