import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { loggedIn, ok, refused, type Visitor } from './helpers.ts';
import { refund, statement, toll, topUp } from './statement.ts';

const LOAD = { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000', feeKept: 'on', startedAt: '2026-01-05T08:00' };
/** Truck 1 ran from 5 January to 7 January 18:30, then began its next trip on 9 January. */
async function fleet(t: TestContext) {
  const owner = await loggedIn(t);
  await ok(owner.post('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG' }));
  await ok(owner.post('/api/trucks', { name: 'Truck 2', registration: 'HR00T0002', fuel: 'Diesel' }));
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: '2026-01-07T18:30' }));
  await ok(owner.post('/api/trips', { ...LOAD, from: 'Town B', to: 'Town C', startedAt: '2026-01-09T08:00' }));
  return owner;
}
const page = async (owner: Visitor) => (await owner.get('/api/fastag')).json;
const trip = async (owner: Visitor, id: number) => (await owner.get('/api/trips')).json.trips.find((x: any) => x.id === id);
const upload = (owner: Visitor, csv: string) => ok(owner.post('/api/statements', { csv }));
const OUTSIDE = 'HR00X0009';
const ON_TRIP = toll({ at: '06-01-2026 10:00:00', id: '1', amount: 80 }), NEAR = toll({ at: '07-01-2026 18:10:00', id: '2', amount: 100 }), IDLE = toll({ at: '08-01-2026 12:00:00', id: '3', amount: 45.5 });

test('a statement charges each toll to its trip, and a second upload adds nothing', async t => {
  const owner = await fleet(t), csv = statement(ON_TRIP, NEAR, IDLE, topUp('7-7', '05-01-2026 09:00:00', 3000));
  assert.deepEqual(await upload(owner, csv), { tolls: 3, topUps: 1, unclear: 0, skipped: 0 });
  const first = await page(owner), one = await trip(owner, 1);
  assert.deepEqual([one.tolls, one.toll_count, one.tolls_to_check, one.costs], [180_00, 2, 1, 0]);
  assert.deepEqual(first.topUps, { count: 1, total: 3000_00 });
  assert.deepEqual(first.toCheck.map((x: any) => [x.amount, x.trip_id, x.to_check]), [[100_00, 1, 'change'], [45_50, null, 'none']]);

  assert.deepEqual(await upload(owner, csv), { tolls: 0, topUps: 0, unclear: 0, skipped: 4 });
  assert.deepEqual(await page(owner), first);
  // The next week's file overlaps the first one, and only its new toll is added.
  assert.deepEqual(await upload(owner, statement(IDLE, toll({ at: '10-01-2026 09:00:00', id: '4', amount: 60 }))), { tolls: 1, topUps: 0, unclear: 0, skipped: 1 });
  assert.equal((await trip(owner, 2)).tolls, 60_00);
});

test('a bad file saves nothing', async t => {
  const owner = await fleet(t), csv = statement(ON_TRIP, NEAR);
  await refused(owner.post('/api/statements', {}), /Choose the statement/);
  await refused(owner.post('/api/statements', { csv: 'hello' }), /not the FASTag statement/);
  await refused(owner.post('/api/statements', { csv: csv.replace(/07-01-2026 18:10:00/g, 'soon') }), /row 4/);
  assert.deepEqual((await page(owner)).totals, []);
});

test('a person settles tolls, and the choice stays until the trips say something new', async t => {
  const owner = await fleet(t);
  await upload(owner, statement(ON_TRIP, NEAR, IDLE, toll({ at: '08-01-2026 13:00:00', id: '5', amount: 50 })));
  const id = async (amount: number) => (await page(owner)).toCheck.find((x: any) => x.amount === amount)?.id;
  const near = await id(100_00), idle = [await id(45_50), await id(50_00)];
  await ok(owner.post('/api/tolls/place', { ids: [near], place: '2' }));
  await ok(owner.post('/api/tolls/place', { ids: idle, place: 'truck' }));
  assert.deepEqual((await page(owner)).toCheck, []);
  assert.deepEqual([(await trip(owner, 1)).tolls, (await trip(owner, 2)).tolls], [80_00, 100_00]);
  assert.deepEqual((await page(owner)).totals.find((x: any) => x.trip_id === null), { truck_id: 1, trip_id: null, before_start: false, count: 2, total: 95_50 });
  await refused(owner.post('/api/tolls/place', { ids: [near], place: '99' }), /not found on this truck/);
  await refused(owner.post('/api/tolls/place', { ids: [], place: '1' }), /not found/);

  // An unrelated change leaves the choices alone.
  await ok(owner.put('/api/trips/2', { ...LOAD, from: 'Town B', to: 'Town D', startedAt: '2026-01-09T08:00' }));
  assert.deepEqual((await page(owner)).toCheck, []);
  // Starting the second trip earlier puts both idle tolls inside it, and changes the trip chosen for the other. The answers stay, and are asked about again.
  await ok(owner.put('/api/trips/2', { ...LOAD, from: 'Town B', to: 'Town D', startedAt: '2026-01-08T08:00' }));
  assert.equal((await trip(owner, 2)).tolls, 100_00);
  const again = (await page(owner)).toCheck;
  assert.deepEqual(again.map((x: any) => [x.to_check, x.trip_id, x.auto_trip_id]), [['moved', 2, 1], ['moved', null, 2], ['moved', null, 2]]);
  await ok(owner.post('/api/tolls/place', { ids: again.map((x: any) => x.id), place: '2', version: Math.max(...again.map((x: any) => x.version)) }));
  assert.deepEqual([(await page(owner)).toCheck, (await trip(owner, 2)).tolls], [[], 195_50]);
  await refused(owner.post('/api/tolls/place', { ids: [again[0].id], place: 'truck', version: again[0].version }), /has changed/);
  assert.deepEqual((await owner.get('/api/trips/2/tolls')).json.map((x: any) => x.cost), [50_00, 45_50, 100_00]);
});

test('tolls nobody has settled move to a forgotten trip by themselves', async t => {
  const owner = await fleet(t);
  await upload(owner, statement(IDLE));
  await ok(owner.put('/api/trips/2', { ...LOAD, from: 'Town B', to: 'Town C', startedAt: '2026-01-08T08:00' }));
  assert.deepEqual([(await trip(owner, 2)).tolls, (await page(owner)).toCheck.length], [45_50, 0]);
});

test('a trip moved to another truck leaves its tolls with the truck that paid them', async t => {
  const owner = await fleet(t);
  await upload(owner, statement(ON_TRIP));
  const change = (truckId: string) => ok(owner.put('/api/trips/1', { ...LOAD, truckId, endedAt: '2026-01-07T18:30' }));
  await change('2');
  assert.deepEqual([(await trip(owner, 1)).tolls, (await page(owner)).toCheck.map((x: any) => x.to_check)], [0, ['none']]);
  await change('1');
  assert.deepEqual([(await trip(owner, 1)).tolls, (await page(owner)).toCheck], [80_00, []]);
});

test('a toll that comes after unloading changes the trip and keeps the old figure', async t => {
  const owner = await fleet(t);
  await upload(owner, statement(ON_TRIP));
  await upload(owner, statement(ON_TRIP, toll({ at: '06-01-2026 12:00:00', processed: '09-01-2026 08:00:00', id: '6', amount: 130 }, 'Toll Debit adjustment')));
  const [latest] = (await owner.get('/api/trips/1/history')).json;
  assert.deepEqual([latest.old_values, latest.new_values], [{ tolls: 80_00 }, { tolls: 210_00 }]);
  assert.match(latest.reason, /FASTag statement/);
});

test('vehicles outside the business are kept apart, and an unknown tag waits for an answer', async t => {
  const owner = await fleet(t);
  await upload(owner, statement(ON_TRIP, toll({ vehicle: OUTSIDE, at: '06-01-2026 10:00:00', id: '8', amount: 300 })));
  const tag = async () => (await page(owner)).tags.find((x: any) => x.vehicle === OUTSIDE), { id } = await tag();
  assert.deepEqual([(await tag()).truck_id, (await tag()).outside, (await tag()).total], [null, false, 300_00]);
  assert.equal((await page(owner)).totals.length, 1);
  await refused(owner.put(`/api/tags/${id}`, { belongs: '' }), /Choose the truck/);
  await refused(owner.put(`/api/tags/${id}`, { belongs: '77' }), /truck was not found/);
  await ok(owner.put(`/api/tags/${id}`, { belongs: 'outside' }));
  assert.equal((await tag()).outside, true);
  assert.deepEqual([(await page(owner)).totals.length, (await page(owner)).toCheck.length, (await trip(owner, 1)).tolls], [1, 0, 80_00]);
  const old = await tag();
  // Marked by mistake: given to the truck, its toll goes to the trip, and back out again.
  await ok(owner.put(`/api/tags/${id}`, { belongs: '1' }));
  assert.equal((await trip(owner, 1)).tolls, 380_00);
  await refused(owner.put(`/api/tags/${id}`, { belongs: 'outside', version: old.version }), /has changed/);
  await ok(owner.put(`/api/tags/${id}`, { belongs: 'outside' }));
  assert.equal((await trip(owner, 1)).tolls, 80_00);
});

test('a tag follows the truck number typed in Settings, before or after the upload', async t => {
  const owner = await fleet(t);
  await upload(owner, statement(toll({ vehicle: 'HR00T0003', at: '06-01-2026 10:00:00', id: '1', amount: 80 })));
  await ok(owner.put('/api/trucks/1', { name: 'Truck 1', registration: 'HR 00 T 0003', fuel: 'CNG' }));
  assert.equal((await trip(owner, 1)).tolls, 80_00);
  await ok(owner.put('/api/trucks/1', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG' }));
  // A new number plate does not take a truck's past tolls away.
  assert.equal((await trip(owner, 1)).tolls, 80_00);
  // Another truck with exactly the tag's number gets it.
  await ok(owner.put('/api/trucks/2', { name: 'Truck 2', registration: 'HR00T0003', fuel: 'Diesel' }));
  assert.deepEqual([(await trip(owner, 1)).tolls, (await page(owner)).tags[0].truck_id], [0, 2]);
});

test('an unfamiliar row costs nothing until a person says what it is', async t => {
  const owner = await fleet(t);
  await upload(owner, statement(ON_TRIP, refund({ at: '06-01-2026 11:00:00', id: '20', amount: 30 }), topUp('21', '06-01-2026 11:00:00', 500, 'Pool correction')));
  const [first, second] = (await page(owner)).toCheck;
  assert.deepEqual([first.kind, first.wording, (await trip(owner, 1)).tolls], ['unclear', 'Toll Credit Reversal', 80_00]);
  await ok(owner.put(`/api/tolls/${first.id}/kind`, { kind: 'refund' }));
  assert.equal((await trip(owner, 1)).tolls, 50_00);
  await refused(owner.put(`/api/tolls/${second.id}/kind`, { kind: 'refund' }), /Choose the truck/);
  await ok(owner.put(`/api/tolls/${second.id}/kind`, { kind: 'ignored' }));
  assert.deepEqual([(await page(owner)).toCheck.length, (await page(owner)).notCosts.length], [0, 1]);
  await ok(owner.put(`/api/tolls/${second.id}/kind`, { kind: 'refund', truckId: '1' }));
  assert.equal((await trip(owner, 1)).tolls, -450_00);
  const [plain] = (await owner.get('/api/trips/1/tolls')).json.filter((x: any) => x.kind === 'toll');
  await refused(owner.put(`/api/tolls/${plain.id}/kind`, { kind: 'ignored' }), /already says/);
});

test('a tag is added by hand, assigned, and taken over by the statement that names it', async t => {
  const owner = await fleet(t), tags = async () => (await page(owner)).tags;
  await refused(owner.post('/api/tags', { tag: 'short', belongs: 'none' }), /whole Tag ID/);
  await refused(owner.post('/api/tags', { tag: 'TAG00000001', belongs: '' }), /Choose the truck/);
  await ok(owner.post('/api/tags', { tag: 'tag 0000 0001', belongs: 'none' }));
  await refused(owner.post('/api/tags', { tag: 'TAG00000001', belongs: '1' }), /already saved/);
  const [free] = await tags();
  assert.deepEqual([free.tag, free.truck_id, free.outside], ['TAG00000001', null, false]);
  await ok(owner.put(`/api/tags/${free.id}`, { belongs: '1', version: free.version }));
  await ok(owner.put(`/api/tags/${free.id}`, { belongs: 'none' }));
  await ok(owner.put(`/api/tags/${free.id}`, { belongs: '1' }));
  // The person's choice counts, even though the statement names another vehicle.
  await upload(owner, statement(toll({ tag: 'TAG00000001', vehicle: OUTSIDE, at: '06-01-2026 10:00:00', id: '1', amount: 80 })));
  assert.deepEqual((await tags()).map((x: any) => [x.vehicle, x.truck_id, x.count]), [[OUTSIDE, 1, 1]]);
  assert.equal((await trip(owner, 1)).tolls, 80_00);
  await refused(owner.put(`/api/tags/${free.id}`, { belongs: 'none' }), /has tolls/);
});

test('a deleted tag keeps its tolls, and comes back when restored or charged again', async t => {
  const owner = await fleet(t), other = toll({ vehicle: OUTSIDE, at: '06-01-2026 10:00:00', id: '8', amount: 300 });
  await upload(owner, statement(ON_TRIP, other));
  const tag = async (vehicle: string) => (await page(owner)).tags.find((x: any) => x.vehicle === vehicle), mine = await tag('HR00T0001');
  await refused(owner.put(`/api/tags/${(await tag(OUTSIDE)).id}/removed`, { removed: true }), /First choose whose it is/);
  await ok(owner.put(`/api/tags/${mine.id}/removed`, { removed: true, version: mine.version }));
  assert.deepEqual([(await tag('HR00T0001')).removed, (await trip(owner, 1)).tolls], [true, 80_00]);
  await refused(owner.post('/api/tags', { tag: mine.tag, belongs: '1' }), /Restore it there/);
  await refused(owner.put(`/api/tags/${mine.id}/removed`, { removed: false, version: mine.version }), /has changed/);
  await ok(owner.put(`/api/tags/${mine.id}/removed`, { removed: false }));
  await ok(owner.put(`/api/tags/${mine.id}/removed`, { removed: true }));
  await upload(owner, statement(ON_TRIP));
  assert.equal((await tag('HR00T0001')).removed, true); // nothing new was charged
  await upload(owner, statement(NEAR));
  assert.deepEqual([(await tag('HR00T0001')).removed, (await trip(owner, 1)).tolls], [false, 180_00]);
});
