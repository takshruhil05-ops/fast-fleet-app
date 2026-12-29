import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { asked, ok, OWNER, refused, startApp, type Visitor } from './helpers.ts';
import { fakeTata, LOGIN, parked, snapshot } from './fake-tata.ts';
import type { Secrets } from '../lib/tata.ts';
import { secretsFrom } from '../lib/tata-client.ts';
import { keyId } from '../lib/tata-key.ts';

const TRUCK = { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '90', tata: 'on' };
const START = { at: '2026-01-05T08:00', odometer: '1000', quantity: '72', price: '90', mileage: '8' };
const LOAD = { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000', startedAt: '2026-01-05T08:00' };
const BILL = { truckId: '1', quantity: '54', pump: '5130', filledAt: '2026-01-06T10:20' };
/** 80% down to 30%, filled to 90%, down to 40%, over 800 km. */
const TRIP = [...parked('2026-01-05T08:00', 80, 1000), ...parked('2026-01-06T10:00', 30, 1400), ...parked('2026-01-06T10:20', 90, 1400), ...parked('2026-01-07T18:30', 40, 1800)];

async function fleet(t: TestContext, truck: object = TRUCK) {
  const tata = await fakeTata(t), app = await startApp(t), owner = app.visitor();
  await owner.post('/api/setup', OWNER);
  await ok(owner.post('/api/trucks', truck));
  await ok(owner.put('/api/trucks/1/fuel-start', START));
  const connect = (change: object = {}) => owner.post('/api/tata/connect', { host: tata.host, ...LOGIN, ...change });
  /** Readings as they would have come: one at a time, each a minute after its own time. */
  const send = async (...vehicles: Record<string, unknown>[]) => { for (const v of vehicles) await app.tata.save([v], Date.parse(`${String(v.eventDateTime).slice(0, 19)}Z`) + 60_000); };
  return { tata, app, owner, connect, send };
}
/** A trip of 800 km that Tata watched. */
async function watched(t: TestContext, readings = TRIP, unloaded: object = {}) {
  const f = await fleet(t);
  await ok(f.connect());
  await ok(f.owner.post('/api/trips', LOAD));
  await ok(f.owner.post('/api/unloading', { truckId: '1', endedAt: '2026-01-07T18:30', ...unloaded }));
  await f.send(...readings);
  return f;
}
const fuel = async (owner: Visitor) => (await owner.get('/api/fuel')).json;
const trip = async (owner: Visitor, id = 1) => (await owner.get('/api/trips')).json.trips.find((x: any) => x.id === id);
const used = async (owner: Visitor, id = 1) => { const x = await trip(owner, id); return [x.fuel_milli, x.fuel_cost, x.fuel_km, x.fuel_state, x.fuel_by]; };
const status = async (owner: Visitor) => (await owner.get('/api/tata')).json;

test('connecting logs in, reads every page, and saves each reading once', async t => {
  const { tata, app, owner, connect } = await fleet(t);
  assert.equal((await status(owner)).connected, false);
  tata.pageSize = 2;
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10); // older ones would be thinned at once
  tata.vehicles = parked(`${yesterday}T08:00`, 80, 1000);
  await ok(connect());
  assert.deepEqual(tata.calls, ['login 200', 'read 200', 'read 200']);
  const now = await status(owner);
  assert.deepEqual([now.connected, now.error], [true, null]);
  const { trucks: [truck] } = await fuel(owner);
  assert.deepEqual([truck.tata.percent, truck.tata.quantity_milli, truck.tata.at], [80, 72_000, `${yesterday}T02:40:00.000Z`]);
  await app.tata.read();
  assert.equal((await status(owner)).readings, 3);
});

test('a refused login is explained without repeating the secret, and is not kept', async t => {
  const { owner, connect } = await fleet(t);
  const res = await connect({ clientSecret: 'wrong-made-up' });
  assert.equal(res.status, 400);
  assert.match(res.json.error, /Tata refused the login/);
  assert.doesNotMatch(res.text, /wrong-made-up/);
  assert.equal((await status(owner)).connected, false);
  await refused(connect({ host: '' }), /address/);
  await refused(connect({ clientId: '' }), /client ID/);
  await refused(connect({ host: 'http://tata.example' }), /https/);
});

test('an expired login is renewed at once', async t => {
  const { tata, app, connect, owner } = await fleet(t);
  await ok(connect());
  tata.expireLogins();
  tata.calls = [];
  await app.tata.read();
  assert.deepEqual(tata.calls, ['read 401', 'login 200', 'read 200']);
  assert.equal((await status(owner)).error, null);
});

test('when Tata fails for one truck, the others are saved and the failure is shown', async t => {
  const { tata, owner, connect } = await fleet(t);
  tata.vehicles = [snapshot('2026-01-05T08:00', 80, 1000)];
  tata.failures = [{ vehicleNumber: 'HR00T0002', code: '404', message: 'No data' }];
  await ok(connect());
  const now = await status(owner);
  assert.deepEqual([now.readings, now.error, now.failures], [1, null, [{ truck: 'HR00T0002', message: 'No data' }]]);
});

test('after too many requests the app waits longer each time, and says so', async t => {
  const { tata, app, owner, connect } = await fleet(t);
  await ok(connect());
  const waits: number[] = [];
  for (let i = 0; i < 2; i++) { tata.next = 429; await assert.rejects(app.tata.read(), /Too many/); waits.push((await status(owner)).keys[0].waitMinutes); }
  assert.deepEqual(waits, [15, 30]);
  const now = await status(owner);
  assert.equal(now.connected, true);
  assert.match(now.error, /Too many/);
  await app.tata.read();
  assert.deepEqual([(await status(owner)).error, (await status(owner)).keys[0].waitMinutes], [null, 5]);
});

test('Tata is read every 2 minutes while a truck is on a trip, and every 5 otherwise', async t => {
  const { app, owner, connect } = await fleet(t);
  await ok(connect());
  assert.equal((await status(owner)).keys[0].waitMinutes, 5);
  await ok(owner.post('/api/trips', LOAD));
  await app.tata.read();
  assert.equal((await status(owner)).keys[0].waitMinutes, 2);
});

test('the app stops itself before Tata\'s hourly limit, also after a restart', async t => {
  const { tata, app, connect } = await fleet(t);
  await ok(connect());
  await app.db.query("INSERT INTO tata_call (status) SELECT 200 FROM generate_series(1, 50)");
  tata.calls = [];
  await assert.rejects(app.tata.read(), /hourly limit/);
  assert.deepEqual(tata.calls, []);
});

test('the real Tata is not contacted while the older fuel app is running, but a fake one on this computer is', async t => {
  let running = true;
  const app = await startApp(t, { tata: { otherAppRuns: async () => running } }), owner = app.visitor(), tata = await fakeTata(t);
  await owner.post('/api/setup', OWNER);
  const real = { host: 'https://tata.invalid', ...LOGIN };
  await refused(owner.post('/api/tata/connect', real), /fuel app/);
  assert.equal((await status(owner)).connected, false);
  assert.equal((await app.db.query('SELECT 1 FROM tata_call')).rows.length, 0);
  await ok(owner.post('/api/tata/connect', { host: tata.host, ...LOGIN }));
  running = false;
  await refused(owner.post('/api/tata/connect', real), /not found|offline/);
});

test('saved details connect again after a restart, and disconnecting forgets them', async t => {
  let kept: Secrets[] = [];
  const vault = { load: async () => kept, save: async (all: Secrets[]) => { kept = all; } };
  const tata = await fakeTata(t), first = await startApp(t, { tata: { vault } }), owner = first.visitor();
  await owner.post('/api/setup', OWNER);
  await owner.post('/api/tata/connect', { host: tata.host, ...LOGIN, clientSecret: 'wrong' });
  assert.deepEqual(kept, []);
  await ok(owner.post('/api/tata/connect', { host: `${tata.host}/`, ...LOGIN }));
  assert.deepEqual(kept, [{ host: tata.host, ...LOGIN }]);
  const second = await startApp(t, { tata: { vault } });
  await second.tata.start();
  assert.equal((await second.tata.status()).connected, true);
  await ok(owner.post('/api/tata/disconnect', { id: (await status(owner)).keys[0].id }));
  assert.deepEqual(kept, []);
  assert.equal((await status(owner)).connected, false);
});

test('a trip takes its fuel, distance and end odometer from Tata, and a found refill makes it estimated', async t => {
  const { owner } = await watched(t);
  // 45 kg at ₹90, then 45 of the 81 kg that cost ₹90 each: the found refill is priced like the last fuel.
  assert.deepEqual(await used(owner), [90_000, 8100_00, 800, 'estimated', 'tata']);
  const { found } = await fuel(owner);
  assert.equal(found.length, 1);
  assert.deepEqual([found[0].truck_id, found[0].quantity_milli, found[0].odometer_km, found[0].at], [1, 54_000, 1400, '2026-01-06T04:50:00.000Z']);
});

test('the real bill replaces the found refill, and the trip\'s history keeps the old figure', async t => {
  const { owner } = await watched(t);
  await ok(owner.post('/api/refills', BILL));
  const page = await fuel(owner);
  assert.deepEqual([page.found.length, page.refills.length, page.refills[0].odometer_km], [0, 1, 1400]);
  assert.equal(page.trucks[0].balance.bought.quantity, 54_000); // not 108
  // The tank at the refill: 27 kg at ₹90 and 54 kg at ₹95 make ₹93.33.
  assert.deepEqual(await used(owner), [90_000, 4050_00 + 4200_00, 800, 'real', 'tata']);
  const [change] = (await owner.get('/api/trips/1/history')).json;
  assert.deepEqual(change.old_values, { fuel_cost: 8100_00, fuel_state: 'estimated' });
});

test('a bill for more than the gauge shows is flagged, and the trip keeps the billed amount', async t => {
  const { owner } = await watched(t);
  await ok(owner.post('/api/refills', { ...BILL, quantity: '80', pump: '7600' }));
  assert.match((await fuel(owner)).review.map((i: any) => i.text).join('|'), /80 kg billed, but only about 54 kg/);
  assert.equal((await used(owner))[0], 116_000);
});

test('a refill entered for another time asks whether it is the one Tata found', async t => {
  const { owner } = await watched(t);
  const late = { ...BILL, filledAt: '2026-01-06T13:00' };
  const res = await owner.post('/api/refills', late);
  assert.equal(res.status, 409);
  assert.match(res.json.question, /Tata saw about 54 kg.*10:20 am.*same one/);
  await ok(owner.post('/api/refills', { ...late, [res.json.leaveKey]: true }));
  let page = await fuel(owner);
  assert.deepEqual([page.refills[0].filled_at, page.found.length], ['2026-01-06T04:50:00.000Z', 0]);
  await ok(owner.delete('/api/refills/1'));
  await ok(owner.post('/api/refills', { ...late, [await asked(owner.post('/api/refills', late), /same one/)]: true }));
  page = await fuel(owner);
  assert.deepEqual([page.refills[0].filled_at, page.found.length], ['2026-01-06T07:30:00.000Z', 1]);
});

test('without a reading at the end the whole trip goes by mileage, and Tata\'s figure returns if readings show the truck stood still', async t => {
  const { owner, send } = await watched(t, TRIP.slice(0, 9), { odometer: '1800' });
  assert.deepEqual((await used(owner)).slice(2), [800, 'estimated', 'mileage']);
  await send(...parked('2026-01-07T17:00', 40, 1800), ...parked('2026-01-07T20:00', 40, 1800));
  assert.deepEqual((await used(owner)).slice(2), [800, 'estimated', 'tata']);
});

test('without a reading or an odometer at the end there is no figure', async t => {
  const { owner } = await watched(t, TRIP.slice(0, 9));
  assert.deepEqual(await used(owner), [null, null, null, 'odometer', null]);
});

test('Tata applies from the truck\'s next trip after it is turned on', async t => {
  const { owner, connect, send } = await fleet(t, { ...TRUCK, tata: undefined });
  await ok(connect());
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.put('/api/trucks/1', TRUCK));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: '2026-01-07T18:30', odometer: '1800' }));
  await ok(owner.post('/api/trips', { ...LOAD, startedAt: '2026-01-07T18:30' }));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: '2026-01-08T18:30' }));
  await send(...TRIP, ...parked('2026-01-08T18:30', 10, 2040));
  assert.equal((await used(owner, 1))[4], 'mileage');
  assert.deepEqual(await used(owner, 2), [27_000, 2430_00, 240, 'estimated', 'tata']);
});

test('a running trip shows its fuel so far, without filling its history', async t => {
  const { owner, connect, send } = await fleet(t);
  await ok(connect());
  await ok(owner.post('/api/trips', LOAD));
  await send(...TRIP.slice(0, 3));
  const before = (await owner.get('/api/trips/1/history')).json.length;
  await send(...TRIP.slice(3, 6));
  const now = await trip(owner);
  assert.deepEqual([now.fuel_milli, now.fuel_km, now.spent - now.fee, now.fuel_by], [45_000, 400, 4050_00, 'tata']);
  assert.equal((await owner.get('/api/trips/1/history')).json.length, before);
});

test('starting fuel can be left to Tata', async t => {
  const { owner, connect, send } = await fleet(t);
  await ok(connect());
  await refused(owner.put('/api/trucks/1/fuel-start', { ...START, odometer: '', at: '2026-01-07T18:30' }), /odometer/);
  await send(...TRIP);
  await ok(owner.put('/api/trucks/1/fuel-start', { at: '2026-01-07T18:30', price: '93', mileage: '8', odometer: '', quantity: '' }));
  const { start } = (await fuel(owner)).trucks[0];
  assert.deepEqual([start.odometer_km, start.quantity_milli], [1800, 36_000]);
});

test('live mileage shows after 100 km, estimated until a real bill sets the scale', async t => {
  const { owner, connect, send } = await fleet(t);
  await ok(connect());
  const drive = Array.from({ length: 13 }, (_, i) => snapshot(`2026-01-05T${String(8 + Math.floor(i / 6)).padStart(2, '0')}:${i % 6}0`, 80 - i, 1000 + i * 9, { ignitionOn: true, speed: 50 }));
  await send(...drive.slice(0, 11)); // 90 km
  assert.equal((await fuel(owner)).trucks[0].tata.live, null);
  await send(...drive); // 108 km on 12% of 90 kg
  const { live } = (await fuel(owner)).trucks[0].tata;
  assert.deepEqual([live.km, live.mileage, live.estimated], [108, 10, true]);
});

test('a truck that went silent with its engine on is named, and a parked one is not', async t => {
  const { owner, connect, send } = await fleet(t);
  await ok(connect());
  await send(...parked('2026-01-05T08:00', 80, 1000));
  assert.equal((await fuel(owner)).trucks[0].tata.silent, false);
  await send(snapshot('2026-01-05T09:00', 79, 1010, { ignitionOn: true, speed: 40 }));
  assert.equal((await fuel(owner)).trucks[0].tata.silent, 2);
});

test('a truck Tata sends that is not in Settings is named', async t => {
  const { owner, connect, send } = await fleet(t);
  await ok(connect());
  await send(snapshot('2026-01-05T08:00', 80, 1000, { registrationNumber: 'HR00T0009' }));
  assert.deepEqual((await status(owner)).unknown, ['HR00T0009']);
});

test('readings older than three months are thinned to one an hour, without changing a trip', async t => {
  const { owner, app, send } = await watched(t);
  await ok(owner.post('/api/refills', BILL));
  const minute = (i: number) => `2026-01-08T${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`;
  await send(...Array.from({ length: 180 }, (_, i) => snapshot(minute(i), 40 - i / 30, 1800 + i, { ignitionOn: true, speed: 60 })));
  const before = await used(owner), all = (await status(owner)).readings;
  await app.tata.thin(Date.parse('2026-06-01'));
  const left = (await status(owner)).readings;
  assert.ok(left < all - 120 && left > 12, `${left} of ${all}`);
  await send(snapshot('2026-01-09T10:00', 20, 2200));
  assert.deepEqual(await used(owner), before);
});

test('moving a saved bill away from the refill Tata found asks again, so the fuel is not counted twice', async t => {
  const { owner } = await watched(t);
  await ok(owner.post('/api/refills', BILL));
  const key = await asked(owner.put('/api/refills/1', { ...BILL, filledAt: '2026-01-06T13:00' }), /same one/);
  assert.equal(key, 'otherRefill');
  await ok(owner.put('/api/refills/1', { ...BILL, filledAt: '2026-01-06T13:00', foundRefill: true }));
  assert.equal((await used(owner))[0], 90_000);
});

test('an odometer from Tata is marked, so that a form does not save it as typed', async t => {
  const { owner } = await watched(t);
  await ok(owner.post('/api/refills', BILL));
  await ok(owner.post('/api/refills', { ...BILL, filledAt: '2026-01-07T18:35', quantity: '1', pump: '95', odometer: '1800' }));
  assert.deepEqual((await fuel(owner)).refills.map((r: any) => [r.odometer_km, r.odometer_by_tata]), [[1800, false], [1400, true]]);
});

test('turning Tata off keeps the refills it had found between trips', async t => {
  const { owner, app, send } = await watched(t, [...TRIP, ...parked('2026-01-07T20:00', 40, 1800), ...parked('2026-01-07T20:20', 80, 1800)]);
  await app.db.query("UPDATE truck SET tata_from = '2026-01-01'"); // turned on before the trip
  await send(snapshot('2026-01-07T21:00', 80, 1800));
  const before = await fuel(owner);
  assert.equal(before.found.length, 2);
  await ok(owner.put('/api/trucks/1', { ...TRUCK, tata: undefined }));
  const after = await fuel(owner);
  assert.deepEqual([after.found.length, after.trucks[0].tata, after.trucks[0].balance], [2, null, before.trucks[0].balance]);
  await ok(owner.post('/api/trips', { ...LOAD, startedAt: '2026-01-08T08:00' }));
  assert.equal((await trip(owner, 2)).tata, false);
  await ok(owner.put('/api/trucks/1', TRUCK));
  assert.equal((await fuel(owner)).found.length, 2);
});

test('readings add nothing to the history of a running trip, also once a bill is entered', async t => {
  const { owner, connect, send } = await fleet(t);
  await ok(connect());
  await ok(owner.post('/api/trips', LOAD));
  await send(...TRIP.slice(0, 9));
  await ok(owner.post('/api/refills', BILL));
  const drive = (from: number) => Array.from({ length: 12 }, (_, i) => snapshot(`2026-01-06T${11 + Math.floor((from + i) / 6)}:${(from + i) % 6}0`, 90 - (from + i), 1400 + (from + i) * (10 + from), { ignitionOn: true, speed: 50 }));
  await send(...drive(0));
  const before = (await owner.get('/api/trips/1/history')).json.length;
  await send(...drive(12));
  assert.equal((await owner.get('/api/trips/1/history')).json.length, before);
});

test('disconnecting while a connection is being made still forgets the details', async t => {
  let kept: Secrets[] = [];
  const vault = { load: async () => kept, save: async (all: Secrets[]) => { kept = all; } };
  const tata = await fakeTata(t), app = await startApp(t, { tata: { vault } });
  await Promise.all([app.tata.connect({ host: tata.host, ...LOGIN }), app.tata.disconnect({ id: keyId(LOGIN.clientId) })]);
  assert.deepEqual(kept, []);
  assert.equal((await app.tata.status()).connected, false);
});

test('a login lifetime given in minutes is not taken for seconds', async t => {
  const { tata, app, connect } = await fleet(t);
  tata.lifetime = 5;
  await ok(connect());
  await app.tata.read();
  assert.deepEqual(tata.calls, ['login 200', 'read 200', 'read 200']);
});

test('details set on the server must use https', async t => {
  const app = await startApp(t, { tata: { fixed: [{ host: 'http://tata.invalid', clientId: 'made-up', clientSecret: 'made-up' }] } });
  await app.tata.start();
  const now = await app.tata.status();
  assert.equal(now.connected, false);
  assert.match(now.error!, /https/);
});

test('a refill typed in ahead of Tata\'s last reading does not make a running trip look idle', async t => {
  const { owner, connect, send } = await fleet(t);
  await ok(connect());
  await ok(owner.post('/api/trips', LOAD));
  await send(...parked('2026-01-05T08:00', 80, 1000), ...parked('2026-01-06T10:00', 30, 1400));
  await ok(owner.post('/api/refills', { ...BILL, filledAt: '2026-01-07T10:00', odometer: '1720' }));
  assert.deepEqual((await ok(owner.get('/api/home?from=2026-01-01&to=2026-01-31'))).trucks[0].lines, []);
});

const SECOND = { ...LOGIN, clientId: 'made-up-id-2' }, truck2 = { registrationNumber: 'HR00T0002' };
/** Truck 1 on one key; trucks 2 and 3 on another. */
async function twoKeys(t: TestContext) {
  const f = await fleet(t);
  for (const n of [2, 3]) await ok(f.owner.post('/api/trucks', { ...TRUCK, name: `Truck ${n}`, registration: `HR00T000${n}` }));
  f.tata.vehicles = [snapshot('2026-01-05T08:00', 80, 1000)];
  f.tata.others[SECOND.clientId] = [snapshot('2026-01-05T08:00', 60, 5000, truck2), snapshot('2026-01-05T08:00', 50, 7000, { registrationNumber: 'HR00T0003' })];
  await ok(f.connect());
  await ok(f.owner.post('/api/tata/connect', { ...SECOND, host: '' })); // the address of the first key
  return f;
}
const onKeys = async (owner: Visitor) => (await status(owner)).keys.map((k: any) => k.trucks.map((x: any) => x.name));

test('several API keys are read together, and each shows the trucks on it', async t => {
  const { owner, tata, app } = await twoKeys(t);
  assert.deepEqual(await onKeys(owner), [['Truck 1'], ['Truck 2', 'Truck 3']]);
  assert.deepEqual((await fuel(owner)).trucks.map((x: any) => x.tata.percent), [80, 60, 50]);
  tata.calls = [];
  await app.tata.read();
  assert.deepEqual(tata.calls, ['read 200', 'read 200']);
  assert.doesNotMatch((await owner.get('/api/tata')).text, /made-up/);
});

test('a truck that moves to another key is shown there', async t => {
  const { owner, tata, app } = await twoKeys(t);
  tata.others[SECOND.clientId]!.shift();
  tata.vehicles.push(snapshot('2026-01-05T09:00', 59, 5000, truck2));
  await app.tata.read();
  assert.deepEqual(await onKeys(owner), [['Truck 1', 'Truck 2'], ['Truck 3']]);
});

test('when one key fails, the others go on', async t => {
  const { owner, tata, app } = await twoKeys(t);
  tata.down = SECOND.clientId;
  tata.vehicles = [snapshot('2026-01-05T09:00', 70, 1100)];
  await assert.rejects(app.tata.read(), /no readings/);
  const { keys } = await status(owner);
  assert.equal(keys[0].error, null);
  assert.match(keys[1].error, /no readings/);
  assert.equal((await fuel(owner)).trucks[0].tata.percent, 70);
});

test('each key has its own hourly limit', async t => {
  const { owner, tata, app } = await twoKeys(t);
  await app.db.query("INSERT INTO tata_call (status, source) SELECT 200, $1 FROM generate_series(1, 50)", [keyId(LOGIN.clientId)]);
  tata.calls = [];
  await assert.rejects(app.tata.read(), /hourly limit/);
  assert.deepEqual(tata.calls, ['read 200']);
  assert.deepEqual((await status(owner)).keys.map((k: any) => k.error === null), [false, true]);
});

test('a key can be changed or removed without touching the others, and a refused change keeps the old one', async t => {
  let kept: Secrets[] = [];
  const vault = { load: async () => kept, save: async (all: Secrets[]) => { kept = all; } };
  const tata = await fakeTata(t), app = await startApp(t, { tata: { vault } }), owner = app.visitor(), ids = () => kept.map(s => s.clientId);
  await owner.post('/api/setup', OWNER);
  for (const id of ['made-up-id-2', 'made-up-id-3']) tata.others[id] = [];
  await ok(owner.post('/api/tata/connect', { host: tata.host, ...LOGIN }));
  await ok(owner.post('/api/tata/connect', SECOND));
  const [first] = (await status(owner)).keys;
  await refused(owner.post('/api/tata/connect', { ...LOGIN, clientSecret: 'wrong', id: first.id }), /refused the login/);
  assert.deepEqual(kept, [{ host: tata.host, ...LOGIN }, { host: tata.host, ...SECOND }]);
  assert.equal((await status(owner)).error, null);
  await ok(owner.post('/api/tata/connect', { ...LOGIN, clientId: 'made-up-id-3', id: first.id }));
  assert.deepEqual(ids(), ['made-up-id-3', 'made-up-id-2']);
  await ok(owner.post('/api/tata/connect', SECOND)); // the same key again does not make a second one
  assert.deepEqual(ids(), ['made-up-id-3', 'made-up-id-2']);
  await ok(owner.post('/api/tata/disconnect', { id: (await status(owner)).keys[0].id }));
  assert.deepEqual(ids(), ['made-up-id-2']);
  await refused(owner.post('/api/tata/disconnect', {}), /no longer here/);
  const again = await startApp(t, { tata: { vault } });
  await again.tata.start();
  assert.deepEqual((await again.tata.status()).keys.map(k => k.id), [keyId('made-up-id-2')]);
});

test('keys that could not be read at the start are not lost when one is added', async t => {
  let locked = true, kept: Secrets[] = [];
  const vault = { load: async () => { if (locked) throw new Error('locked'); return kept; }, save: async (all: Secrets[]) => { kept = all; } };
  const tata = await fakeTata(t), app = await startApp(t, { tata: { vault } });
  tata.others[SECOND.clientId] = [];
  kept = [{ host: tata.host, ...LOGIN }];
  await app.tata.start();
  assert.match((await app.tata.status()).error!, /locked/);
  locked = false;
  await app.tata.connect({ host: tata.host, ...SECOND });
  assert.deepEqual(kept.map(s => s.clientId), [LOGIN.clientId, SECOND.clientId]);
});

test('a truck is not called silent because of answers to another key', async t => {
  const { owner, app } = await twoKeys(t), on = { ignitionOn: true, speed: 50 }, [one, two] = [keyId(LOGIN.clientId), keyId(SECOND.clientId)];
  const at = (time: string) => new Date(`2026-01-06T${time}:00+05:30`), silent = async () => (await fuel(owner)).review.filter((i: any) => i.kind.startsWith('silen')).map((i: any) => i.kind);
  await ok(owner.post('/api/trips', { ...LOAD, truckId: '2' }));
  await app.db.query('DELETE FROM tata_call');
  const send = (time: string, km: number) => app.tata.save([snapshot(`2026-01-06T${time}`, 60, km, { ...truck2, ...on })], at(time).getTime() + 60_000, two);
  await send('10:00', 5000); await send('11:00', 5040);
  const answers = async (source: string) => { for (const time of ['10:10', '10:20', '10:30', '10:40', '10:50', '14:00']) await app.db.query('INSERT INTO tata_call (at, status, source) VALUES ($1, 200, $2)', [at(time).toISOString(), source]); };
  await answers(one);
  assert.deepEqual(await silent(), []);
  await answers(two);
  assert.deepEqual((await silent()).sort(), ['silence', 'silent']);
});

test('a server can be given several keys', () => {
  const env = { TATA_HOST: 'a', TATA_CLIENT_ID: 'one', TATA_CLIENT_SECRET: 's', TATA_CLIENT_ID_2: 'two', TATA_CLIENT_SECRET_2: 's', TATA_HOST_3: 'b', TATA_CLIENT_ID_3: 'three', TATA_CLIENT_SECRET_3: 's' };
  assert.deepEqual(secretsFrom(env).map(s => [s.host, s.clientId]), [['a', 'one'], ['a', 'two'], ['b', 'three']]);
  assert.deepEqual(secretsFrom({}), []);
});
