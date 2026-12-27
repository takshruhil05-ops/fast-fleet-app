import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { loggedIn, ok, OWNER, refused, startApp, type Visitor } from './helpers.ts';
import { parked, snapshot } from './fake-tata.ts';
import { statement, toll, topUp } from './statement.ts';

const LOAD = { truckId: '1', from: 'Town A', to: 'Town B', source: 'Transporter', freight: '20000', startedAt: '2026-01-05T08:00' };
const START = { at: '2026-01-05T08:00', odometer: '1000', full: 'on', price: '90', mileage: '8' };
const BILL = { truckId: '1', quantity: '30', pump: '2700', filledAt: '2026-01-06T10:20', odometer: '1100' };
const ENDED = { truckId: '1', endedAt: '2026-01-07T18:30', odometer: '1240', bhatta: '0' };

const home = async (owner: Visitor) => ok(owner.get('/api/home'));
const items = async (owner: Visitor): Promise<any[]> => (await home(owner)).review;
const kinds = async (owner: Visitor) => (await items(owner)).map(i => i.kind);
const find = async (owner: Visitor, kind: string) => (await items(owner)).find(i => i.kind === kind);
const check = (owner: Visitor, item: any, note = '') => owner.post('/api/review/check', { id: item.id, figures: item.figures, note });
const trip = async (owner: Visitor, id = 1) => (await owner.get('/api/trips')).json.trips.find((x: any) => x.id === id);

async function setUp(owner: Visitor, truck: object = {}) {
  await ok(owner.post('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '90', ...truck }));
  await ok(owner.put('/api/trucks/1/fuel-start', START));
}
/** One truck on one trip, unloaded on 7 January. It is now `now`. */
async function fleet(t: TestContext, now = '2026-01-08T06:00:00Z', unloaded: object | null = ENDED) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) });
  const owner = await loggedIn(t);
  await setUp(owner);
  await ok(owner.post('/api/trips', LOAD));
  if (unloaded) await ok(owner.post('/api/unloading', unloaded));
  return owner;
}
const goTo = async (t: TestContext, owner: Visitor, now: string) => { t.mock.timers.setTime(Date.parse(now)); await ok(owner.post('/api/login', OWNER)); };
/** A truck that Tata reads. Readings come one at a time, each a minute after its own time. */
async function watched(t: TestContext) {
  const app = await startApp(t), owner = app.visitor();
  await owner.post('/api/setup', OWNER);
  await setUp(owner, { tata: 'on' });
  await ok(owner.post('/api/trips', LOAD));
  const send = async (...vehicles: Record<string, unknown>[]) => { for (const v of vehicles) await app.tata.save([v], Date.parse(`${String(v.eventDateTime).slice(0, 19)}Z`) + 60_000); };
  return { app, owner, send };
}

test('a trip with nothing wrong puts nothing on the list', async t => {
  assert.deepEqual(await items(await fleet(t)), []);
});

test('a pump and payment that differ keep the trip open, until the note is written or the record is put right', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/refills', { ...BILL, paid: '2750', gapOk: true }));
  const item = await find(owner, 'gapOk');
  assert.deepEqual([item.group, item.title, item.when, item.text, item.fix.href], [1, 'Truck 1', '6 Jan, 10:20 am', 'Pump ₹2,700, paid ₹2,750. Possible cause: tip or wrong entry.', '/trips?refill=1']);
  assert.deepEqual((await trip(owner)).to_review, ['Pump ₹2,700, paid ₹2,750. Possible cause: tip or wrong entry.']);
  await refused(owner.post('/api/trips/1/close'), /Pump ₹2,700, paid ₹2,750/);

  await refused(check(owner, item), /what you found/);
  await ok(check(owner, item, 'Tip to the pump boy'));
  assert.deepEqual([await kinds(owner), (await trip(owner)).to_review], [[], []]);
  const { checked } = await home(owner);
  assert.deepEqual(checked.map((c: any) => [c.title, c.words, c.note]), [['Truck 1', '6 Jan, 10:20 am: Pump ₹2,700, paid ₹2,750. Possible cause: tip or wrong entry.', 'Tip to the pump boy']]);

  // Another change to the refill leaves it cleared. New figures bring it back, and the right ones take it away.
  await ok(owner.put('/api/refills/1', { ...BILL, paid: '2750', gapOk: true, odometer: '1101' }));
  assert.deepEqual(await kinds(owner), []);
  await ok(owner.put('/api/refills/1', { ...BILL, paid: '2800', gapOk: true }));
  assert.deepEqual(await kinds(owner), ['gapOk']);
  await refused(check(owner, item, 'Same as before'), /has changed/);
  await ok(owner.put('/api/refills/1', { ...BILL, paid: '2710' }));
  assert.deepEqual(await kinds(owner), []);
});

test('each item has a short name and one figure', async t => {
  const owner = await fleet(t), of = (list: any[]) => list.map(i => [i.name, i.much]);
  await ok(owner.post('/api/refills', { ...BILL, paid: '2750', gapOk: true, odometer: '' }));
  await ok(owner.post('/api/expenses', { countsIn: 'other', what: 'Rent', amount: '500', paidBy: 'unknown', spentOn: '2026-01-02' }));
  await ok(owner.post('/api/trucks', { name: 'Truck 2', registration: 'HR00T0002', fuel: 'Diesel' }));
  assert.deepEqual(of(await items(owner)), [['Pump and payment differ', '₹50'], ['Odometer', 'Missing'], ['Starting fuel', 'Missing'], ['Who paid?', '₹500']]);
});

test('groups come in their order, and the oldest first in each', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/expenses', { countsIn: 'other', what: 'Rent', amount: '500', paidBy: 'unknown', spentOn: '2026-01-02' }));
  await ok(owner.post('/api/refills', { ...BILL, odometer: '', filledAt: '2026-01-07T09:00' }));
  await ok(owner.post('/api/refills', { ...BILL, pump: '2800', odometer: '', paid: '2850', gapOk: true }));
  assert.deepEqual((await items(owner)).map(i => [i.group, i.kind, i.when]),
    [[1, 'gapOk', '6 Jan, 10:20 am'], [2, 'odometer', '6 Jan, 10:20 am'], [2, 'odometer', '7 Jan, 9:00 am'], [4, 'payer', '2 Jan']]);
  // Outside group 1 no note is needed, and who paid does not hold up a trip.
  assert.equal((await trip(owner)).to_review.length, 3);
  for (const item of (await items(owner)).filter(i => i.group > 1)) await ok(check(owner, item));
  assert.deepEqual(await kinds(owner), ['gapOk']);
});

test('the same expense twice keeps its trip open, and deleting one takes it away', async t => {
  const owner = await fleet(t), parking = { countsIn: 'trip', tripId: '1', what: 'Parking', amount: '300', paidBy: 'business', spentOn: '2026-01-06' };
  await ok(owner.post('/api/expenses', parking));
  await ok(owner.post('/api/expenses', { ...parking, spentOn: '2026-01-07', notSame: true }));
  const item = await find(owner, 'same-expense');
  assert.deepEqual([item.group, item.trip_ids], [2, [1]]);
  assert.match(item.text, /^Entered twice\? Parking, ₹300, and Parking on 6 Jan/);
  await ok(owner.delete('/api/expenses/2'));
  assert.deepEqual(await kinds(owner), []);
  await ok(owner.post('/api/drivers', { name: 'Driver A' }));
  for (const amount of ['1000', '1200']) await ok(owner.post('/api/expenses', { diary: true, tripId: '1', driverId: '1', amount, notSame: true }));
  assert.deepEqual((await trip(owner)).to_review, ['Two diary totals for one trip: ₹1,000 and ₹1,200.']);
});

test('tolls near a trip change stop closing, tolls on no trip do not, and checking them leaves them where they are', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/statements', { csv: statement(toll({ at: '07-01-2026 18:10:00', id: '1', amount: 100 }), toll({ at: '08-01-2026 09:00:00', id: '2', amount: 50 }), toll({ at: '08-01-2026 10:00:00', id: '3', amount: 60 })) }));
  assert.deepEqual((await items(owner)).map(i => [i.kind, i.text, i.stops]), [['toll-change', 'Toll of ₹100: close to a trip change.', true], ['toll-none', '2 tolls, ₹110: not on any trip.', false]]);
  for (const item of await items(owner)) await ok(check(owner, item));
  assert.deepEqual([await kinds(owner), (await trip(owner)).to_review, (await trip(owner)).tolls], [[], [], 100_00]);
  assert.deepEqual((await owner.get('/api/fastag')).json.toCheck, []);
  // The trip ended before the first toll after all, so its place is asked about again.
  await ok(owner.put('/api/trips/1', { ...LOAD, endedAt: '2026-01-07T17:00', odometer: '1240' }));
  assert.deepEqual(await kinds(owner), ['toll-moved']);
  // Each later change of the dates asks again, also after an answer.
  await ok(check(owner, (await items(owner))[0]));
  assert.deepEqual(await kinds(owner), []);
  await ok(owner.put('/api/trips/1', { ...LOAD, endedAt: '2026-01-07T12:00', odometer: '1240' }));
  assert.deepEqual([await kinds(owner), (await trip(owner)).to_review.length], [['toll-moved'], 1]);
});

test('another limit for tolls asks nothing again about a toll a person placed', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/statements', { csv: statement(toll({ at: '07-01-2026 18:10:00', id: '1', amount: 100 })) }));
  await ok(owner.post('/api/tolls/place', { ids: [1], place: 'truck' }));
  assert.deepEqual(await kinds(owner), []);
  await ok(owner.put('/api/limits', { tollMinutes: '10' }));
  assert.deepEqual([await kinds(owner), (await trip(owner)).tolls], [[], 0]);
});

test('freight far from usual and more freight than is due are listed without stopping a trip', async t => {
  const owner = await fleet(t);
  await ok(owner.put('/api/trips/1', { ...LOAD, freight: '4000', freightOk: true, endedAt: ENDED.endedAt, odometer: '1240' }));
  await ok(owner.post('/api/receipts', { tripId: '1', amount: '4500', receivedBy: 'bank', receivedOn: '2026-01-08', moreOk: true }));
  assert.deepEqual((await items(owner)).map(i => [i.kind, i.group, i.stops, i.text]), [
    ['freight', 2, false, 'Town A to Town B: freight ₹4,000 is far from usual. Possible cause: wrong entry.'],
    ['over', 2, false, 'Town A to Town B: ₹500 more received than due. Possible cause: extra payment or wrong entry.']]);
});

test('a toll charged twice within an hour, an unknown tag and an unfamiliar row are listed', async t => {
  const owner = await fleet(t), at = (time: string, id: string, more = {}) => toll({ at: `06-01-2026 ${time}`, id, amount: 80, ...more });
  await ok(owner.post('/api/statements', { csv: statement(at('10:00:00', '1'), at('10:20:00', '2'), at('12:00:00', '3'), at('10:00:00', '4', { plaza: 'Other Plaza' }), at('10:00:00', '5', { vehicle: 'HR00X0009' }),
    toll({ at: '06-01-2026 15:00:00', id: '6', amount: 30 }, 'Something new')) }));
  const list = await items(owner);
  assert.deepEqual(list.map(i => [i.kind, i.stops, i.can_check]), [['tag', false, true], ['same-toll', true, true], ['unclear', true, false]].toSorted((a, b) => list.findIndex(i => i.kind === a[0]) - list.findIndex(i => i.kind === b[0])));
  assert.equal((await find(owner, 'same-toll')).text, 'Charged twice? ₹80 at Made-up Plaza.');
  assert.match((await find(owner, 'tag')).text, /^1 toll from an unknown tag, HR00X0009/);
  await refused(check(owner, await find(owner, 'unclear')), /Put the record right/);
});

test('freight, proof, diary and statement are listed only once they are late', async t => {
  const owner = await fleet(t, '2026-01-09T06:00:00Z');
  await ok(owner.put('/api/trips/1', { ...LOAD, endedAt: ENDED.endedAt, odometer: '1240', dueTerms: '2026-01-12' }));
  assert.deepEqual(await kinds(owner), []);
  await goTo(t, owner, '2026-01-10T06:00:00Z');
  assert.deepEqual(await kinds(owner), ['proof']);
  await goTo(t, owner, '2026-01-12T06:00:00Z');
  assert.deepEqual(await kinds(owner), ['proof', 'still']);
  await goTo(t, owner, '2026-01-13T06:00:00Z');
  assert.deepEqual((await items(owner)).map(i => [i.group, i.kind]), [[3, 'proof'], [3, 'overdue'], [4, 'statement'], [4, 'still']]);
  assert.deepEqual([(await find(owner, 'overdue')).name, (await find(owner, 'overdue')).much], ['Freight overdue', '₹20,000']);
  assert.equal((await find(owner, 'overdue')).text, 'Town A to Town B: ₹20,000 overdue.');
  await goTo(t, owner, '2026-01-14T06:00:00Z');
  assert.equal((await find(owner, 'diary')).fix.href, '/expenses?diary=1');
  await ok(owner.post('/api/drivers', { name: 'Driver A' }));
  await ok(owner.post('/api/expenses', { diary: true, tripId: '1', driverId: '1', amount: '900' }));
  await ok(owner.post('/api/receipts', { tripId: '1', amount: '20000', receivedBy: 'bank', receivedOn: '2026-01-13' }));
  await ok(owner.post('/api/statements', { csv: statement(topUp('1', '05-01-2026 07:00:00', 100), topUp('2', '13-01-2026 09:00:00', 100)) }));
  await ok(owner.put('/api/trips/1', { ...LOAD, endedAt: ENDED.endedAt, odometer: '1240', proofSent: '2026-01-08' }));
  assert.deepEqual(await kinds(owner), ['still']);
  await ok(owner.post('/api/idle', { truckId: '1', startedAt: '2026-01-07T18:30' }));
  assert.deepEqual(await kinds(owner), []);
  await ok(owner.post('/api/trips/1/close'));
});

test('a trip that runs for 10 days is listed', async t => {
  const owner = await fleet(t, '2026-01-14T18:00:00Z', null);
  assert.equal(await find(owner, 'long-trip'), undefined);
  await goTo(t, owner, '2026-01-15T06:00:00Z');
  assert.equal((await find(owner, 'long-trip')).text, 'Town A to Town B: still running after 10 days.');
});

test('missing starting fuel is listed for each truck, and holds up its first trip', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/trucks', { name: 'Truck 2', registration: 'HR00T0002', fuel: 'Diesel' }));
  await ok(owner.post('/api/trips', { ...LOAD, truckId: '2' }));
  const item = await find(owner, 'start');
  assert.deepEqual([item.title, item.group, item.stops, item.trip_ids, item.fix.href], ['Truck 2', 2, true, [2], '/trips?start=2']);
});

test('fuel gone from a parked truck stops closing, names the amount and times, and stays cleared', async t => {
  const { owner, send } = await watched(t);
  await send(...parked('2026-01-05T08:00', 80, 1000), ...parked('2026-01-06T10:00', 65, 1100), ...parked('2026-01-06T10:30', 45, 1100), ...parked('2026-01-07T18:30', 40, 1140));
  await ok(owner.post('/api/unloading', ENDED));
  const item = await find(owner, 'loss');
  assert.deepEqual([item.group, item.when, item.text, item.fix], [1, '6 Jan, 10:10 am to 10:30 am', '18 kg fuel gone while parked. Possible cause: theft, engine left running or cylinder valve opened.', null]);
  assert.deepEqual([item.name, item.much], ['Fuel gone', '18 kg']);
  assert.ok((await trip(owner)).to_review.includes(item.text));
  await ok(check(owner, item, 'Repair at the workshop'));
  await send(...parked('2026-01-08T09:00', 40, 1140));
  assert.equal(await find(owner, 'loss'), undefined);
});

test('an alert nobody has checked does not disappear when old readings are thinned', async t => {
  const { app, owner, send } = await watched(t);
  await send(...parked('2026-01-05T08:00', 80, 1000), ...parked('2026-01-06T10:00', 65, 1100), ...parked('2026-01-06T10:30', 45, 1100), ...parked('2026-01-07T18:30', 40, 1140));
  await ok(owner.post('/api/unloading', ENDED));
  const item = await find(owner, 'loss');
  await app.tata.thin(Date.parse('2026-06-01'));
  assert.deepEqual(await find(owner, 'loss'), item);
  await ok(check(owner, item, 'Repair at the workshop'));
  await app.tata.thin(Date.parse('2026-06-01'));
  assert.equal(await find(owner, 'loss'), undefined);
});

test('a truck taken off Tata is not silent', async t => {
  const { app, owner, send } = await watched(t);
  await send(snapshot('2026-01-06T10:00', 80, 1000, { ignitionOn: true, speed: 50 }));
  await app.db.query('INSERT INTO tata_call (at, status) VALUES ($1, 200)', [new Date('2026-01-06T13:01:00+05:30').toISOString()]);
  assert.ok(await find(owner, 'silent'));
  await ok(owner.put('/api/trucks/1', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '90' }));
  assert.equal(await find(owner, 'silent'), undefined);
});

test('a closed cylinder that was opened is listed, and its fuel is not counted as bought', async t => {
  const { owner, send } = await watched(t), rows: Record<string, unknown>[] = [];
  let minutes = 0, km = 1000, percent = 100;
  const log = (speed = 40) => rows.push(snapshot(new Date(Date.parse('2026-01-05T08:00:00Z') + minutes * 60_000).toISOString().slice(0, 16), percent, Math.round(km), { ignitionOn: true, speed }));
  const drive = (far: number, open = 1) => { for (const end = km + far; km < end - 0.01;) { const d = Math.min(8, end - km); km += d; minutes += d * 1.5; percent -= d / 7.2 / open; log(); } };
  const stop = (to: number) => { for (const wait of [6, 24, 6]) { minutes += wait; if (wait === 24) percent = to; log(0); } };
  log(0);
  for (let i = 0; i < 3; i++) { drive(360); stop(100); }
  drive(144, 0.5); stop(80);
  await send(...rows);
  const rise = await find(owner, 'rise');
  assert.match(rise?.text ?? '', /^Fuel rose \d+ kg without a refill\. Possible cause: closed cylinder opened\.$/);
  assert.equal((await ok(owner.get('/api/fuel'))).found.length, 3);
});

test('a refill Tata found waits for its bill, and a bill for more than went in is a possible loss', async t => {
  const { owner, send } = await watched(t);
  await send(...parked('2026-01-05T08:00', 80, 1000), ...parked('2026-01-06T10:00', 30, 1360), ...parked('2026-01-06T10:20', 90, 1360), ...parked('2026-01-06T12:00', 90, 1360));
  const item = await find(owner, 'found');
  assert.deepEqual([item.group, item.stops, item.text, item.when], [2, true, '54 kg refill found.', '6 Jan, 10:20 am']);
  assert.match(item.fix.href, /^\/trips\?bill=1&at=2026-01-06T04%3A50/);
  await ok(owner.post('/api/refills', { ...BILL, odometer: '', quantity: '80', pump: '7200' }));
  const billed = await find(owner, 'bill');
  assert.deepEqual([billed.group, billed.stops, await find(owner, 'found')], [1, true, undefined]);
  assert.match(billed.text, /^80 kg billed, but only about 54 kg went in/);
});

test('silence while the truck moved counts only while the app was asking Tata', async t => {
  const { app, owner, send } = await watched(t), at = (time: string) => new Date(`2026-01-06T${time}:00+05:30`).toISOString();
  const moving = { ignitionOn: true, speed: 50 };
  await send(snapshot('2026-01-06T10:00', 80, 1000, moving), snapshot('2026-01-06T11:00', 74, 1040, moving), snapshot('2026-01-06T11:05', 74, 1042, moving));
  assert.equal(await find(owner, 'silence'), undefined);
  for (const time of ['10:10', '10:20', '10:30', '10:40', '10:50']) await app.db.query('INSERT INTO tata_call (at, status) VALUES ($1, 200)', [at(time)]);
  const item = await find(owner, 'silence');
  assert.deepEqual([item.group, item.stops, item.text, item.when], [1, true, 'No Tata data for 40 km. Possible cause: tracker unplugged or no network.', '6 Jan, 10:00 am to 11:00 am']);
});

test('no data for two hours with the engine on is listed without stopping a trip', async t => {
  const { app, owner, send } = await watched(t);
  await send(snapshot('2026-01-06T10:00', 80, 1000, { ignitionOn: true, speed: 50 }));
  await app.db.query('INSERT INTO tata_call (at, status) VALUES ($1, 200)', [new Date('2026-01-06T12:01:00+05:30').toISOString()]);
  const item = await find(owner, 'silent');
  assert.deepEqual([item.group, item.stops, item.text], [2, false, 'No Tata data for 2 hours. Possible cause: tracker unplugged or no network.']);
});

test('a mileage far below the average of earlier full refills is listed in kg, without stopping a trip', async t => {
  const owner = await fleet(t, '2026-01-20T06:00:00Z', null), fill = (day: number, quantity: number, odometer: number) => ok(owner.post('/api/refills', { ...BILL, full: 'on', quantity: String(quantity), pump: String(quantity * 90), odometer: String(odometer), filledAt: `2026-01-${day}T10:00` }));
  await fill(10, 50, 1400);
  await fill(12, 55, 1800); // 7.3 km per kg after 8 is within 15%
  assert.equal(await find(owner, 'mileage-refill'), undefined);
  await fill(14, 70, 2200); // 800 km on 105 kg is 7.62 km per kg, so 400 km needs 52.5 kg
  const item = await find(owner, 'mileage-refill');
  assert.deepEqual([item.group, item.stops], [2, false]);
  assert.match(item.text, /^18 kg extra fuel used in 400 km\./);
});

test('limits can be changed, are checked, keep their history, and decide what is listed', async t => {
  const owner = await fleet(t), limits = async () => (await owner.get('/api/settings')).json;
  await ok(owner.post('/api/refills', { ...BILL, paid: '2750', gapOk: true }));
  assert.equal((await limits()).limits.pumpGap, 10);
  await refused(owner.put('/api/limits', { pumpGap: 'lots' }), /whole number from 0 to 1000/);
  await refused(owner.put('/api/limits', { lossPercent: '1' }), /from 3 to 50/);
  await ok(owner.put('/api/limits', { pumpGap: '50', reason: 'Small tips' }));
  assert.deepEqual([await kinds(owner), (await limits()).limits.pumpGap, (await limits()).limits.diaryDays], [[], 50, 7]);
  const [changed] = (await owner.get('/api/limits/history')).json;
  assert.deepEqual([changed.old_values, changed.new_values, changed.reason], [{ pumpGap: 10 }, { pumpGap: 50 }, 'Small tips']);
  await refused(owner.put('/api/limits', { pumpGap: '60', version: 0 }), /has changed/);
  // A new limit for trip changes matches the saved tolls again.
  await ok(owner.post('/api/statements', { csv: statement(toll({ at: '07-01-2026 17:40:00', id: '1', amount: 100 })) }));
  assert.deepEqual(await kinds(owner), []);
  await ok(owner.put('/api/limits', { tollMinutes: '60' }));
  assert.deepEqual(await kinds(owner), ['toll-change']);
});
