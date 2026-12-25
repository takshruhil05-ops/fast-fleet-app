import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loggedIn } from './helpers.ts';

const TRUCK = { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '75.5' };

test('a truck is saved with its number tidied and its tank in whole grams', async t => {
  const owner = await loggedIn(t);
  const made = await owner.post('/api/trucks', { ...TRUCK, name: ' Truck 1 ', registration: 'hr 00-t 0001' });
  assert.equal(made.status, 200);
  assert.deepEqual((await owner.get('/api/settings')).json.trucks,
    [{ id: made.json.id, name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', full_tank_milli: 75500, bhatta: null, salary: null, tata_from: null, tata_until: null, tata: false }]);
});

test('editing a truck keeps the old values, with the reason, date and person', async t => {
  const owner = await loggedIn(t), before = Date.now();
  const { id } = (await owner.post('/api/trucks', TRUCK)).json;
  assert.equal((await owner.put(`/api/trucks/${id}`, { ...TRUCK, name: 'Old faithful', fullTank: '80', reason: 'New cylinder fitted' })).status, 200);
  assert.equal((await owner.get('/api/settings')).json.trucks[0].name, 'Old faithful');

  const [edit, made] = (await owner.get(`/api/trucks/${id}/history`)).json;
  assert.deepEqual(edit.old_values, { name: 'Truck 1', full_tank_milli: 75500 });
  assert.deepEqual(edit.new_values, { name: 'Old faithful', full_tank_milli: 80000 });
  assert.equal(edit.reason, 'New cylinder fitted');
  assert.equal(edit.person, 'owner');
  assert.ok(Math.abs(Date.parse(edit.at) - before) < 60_000);
  assert.equal(made.old_values, null);
  assert.equal(made.new_values.registration, 'HR00T0001');
});

test('saving without changing anything adds nothing to the history', async t => {
  const owner = await loggedIn(t);
  const { id } = (await owner.post('/api/trucks', TRUCK)).json;
  await owner.put(`/api/trucks/${id}`, TRUCK);
  assert.equal((await owner.get(`/api/trucks/${id}/history`)).json.length, 1);
});

test('a wrong truck entry is refused with a plain reason, and nothing is saved', async t => {
  const owner = await loggedIn(t);
  await owner.post('/api/trucks', TRUCK);
  const other = { ...TRUCK, name: 'Truck 2', registration: 'HR00T0002' };
  for (const [change, message] of [
    [{ name: '' }, /name/], [{ registration: '12' }, /number/], [{ fuel: 'Petrol' }, /CNG or Diesel/],
    [{ fullTank: '-5' }, /tank/], [{ fullTank: 'lots' }, /tank/], [{ name: 'truck 1' }, /already/], [{ registration: 'HR 00 T 0001' }, /already/]
  ] as const) {
    const res = await owner.post('/api/trucks', { ...other, ...change });
    assert.equal(res.status, 400, JSON.stringify(change));
    assert.match(res.json.error, message);
  }
  assert.equal((await owner.get('/api/settings')).json.trucks.length, 1);
  assert.equal((await owner.put('/api/trucks/999', other)).status, 400);
});

test('the full tank can be left blank', async t => {
  const owner = await loggedIn(t);
  await owner.post('/api/trucks', { ...TRUCK, fullTank: '' });
  assert.equal((await owner.get('/api/settings')).json.trucks[0].full_tank_milli, null);
});

test('a driver is added to a truck, moved to another, and the old truck stays in the history', async t => {
  const owner = await loggedIn(t);
  const one = (await owner.post('/api/trucks', TRUCK)).json.id;
  const two = (await owner.post('/api/trucks', { ...TRUCK, name: 'Truck 2', registration: 'HR00T0002' })).json.id;
  const { id } = (await owner.post('/api/drivers', { name: 'Driver A', truckId: String(one) })).json;
  assert.deepEqual((await owner.get('/api/settings')).json.drivers, [{ id, name: 'Driver A', truck_id: one }]);

  await owner.put(`/api/drivers/${id}`, { name: 'Driver A', truckId: String(two) });
  const [edit] = (await owner.get(`/api/drivers/${id}/history`)).json;
  assert.deepEqual([edit.old_values, edit.new_values], [{ truck_id: one }, { truck_id: two }]);
});

test('a truck has one driver at a time, and a driver may have no truck', async t => {
  const owner = await loggedIn(t);
  const truckId = String((await owner.post('/api/trucks', TRUCK)).json.id);
  const first = (await owner.post('/api/drivers', { name: 'Driver A', truckId })).json.id;
  const clash = await owner.post('/api/drivers', { name: 'Driver B', truckId });
  assert.equal(clash.status, 400);
  assert.match(clash.json.error, /already has a driver/);
  assert.equal((await owner.post('/api/drivers', { name: 'Driver B', truckId: '999' })).status, 400);

  assert.equal((await owner.put(`/api/drivers/${first}`, { name: 'Driver A', truckId: '' })).status, 200);
  assert.equal((await owner.post('/api/drivers', { name: 'Driver B', truckId })).status, 200);
});

test('a second driver with the same name is added only after saying it is someone else', async t => {
  const owner = await loggedIn(t);
  await owner.post('/api/drivers', { name: 'Driver A' });
  const asked = await owner.post('/api/drivers', { name: 'driver a' });
  assert.equal(asked.status, 409);
  assert.match(asked.json.question, /Driver A.*Is this the same one\?/);
  assert.equal((await owner.get('/api/settings')).json.drivers.length, 1);
  assert.equal((await owner.post('/api/drivers', { name: 'driver a', notSame: true })).status, 200);
  assert.equal((await owner.get('/api/settings')).json.drivers.length, 2);
});
