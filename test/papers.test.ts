import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { asked, loggedIn, ok, OWNER, refused, type Visitor } from './helpers.ts';

const PAPER = { truckId: '1', kind: 'insurance', expiresOn: '2026-01-31', active: 'on' };
const LOAD = { truckId: '1', from: 'Town A', to: 'Town B', source: 'Transporter', freight: '20000' };

/** Two trucks, the second on diesel, at 10 am in India on this day. */
async function fleet(t: TestContext, day = '2026-01-10') {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(`${day}T04:30:00Z`) });
  const owner = await loggedIn(t);
  await ok(owner.post('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG' }));
  await ok(owner.post('/api/trucks', { name: 'Truck 2', registration: 'HR00T0002', fuel: 'Diesel' }));
  // Without these, both trucks are on Needs review for another reason.
  for (const id of [1, 2]) await ok(owner.put(`/api/trucks/${id}/fuel-start`, { at: '2026-01-05T08:00', odometer: '1000', full: 'on', quantity: '75', price: '90', mileage: '8' }));
  return owner;
}
const goTo = async (t: TestContext, owner: Visitor, day: string) => { t.mock.timers.setTime(Date.parse(`${day}T04:30:00Z`)); await ok(owner.post('/api/login', OWNER)); };
const review = async (owner: Visitor): Promise<any[]> => (await ok(owner.get('/api/home'))).review;
const papers = async (owner: Visitor): Promise<any[]> => (await ok(owner.get('/api/papers'))).papers;
const paper = async (owner: Visitor, id = 1) => (await papers(owner)).find(p => p.id === id);
const costs = async (owner: Visitor): Promise<any[]> => (await ok(owner.get('/api/expenses'))).costs;

test('every truck lists its usual papers without a date, and only a CNG truck has a cylinder test', async t => {
  const owner = await fleet(t), of = (all: any[], truck: number) => all.filter(p => p.truck_id === truck).map(p => p.name);
  const all = await papers(owner);
  assert.deepEqual(of(all, 1), ['Insurance', 'Permit', 'Fitness certificate', 'Pollution certificate', 'CNG cylinder test', 'Road tax', 'Fleet Edge plan']);
  assert.deepEqual(of(all, 2), ['Insurance', 'Permit', 'Fitness certificate', 'Pollution certificate', 'Road tax', 'Fleet Edge plan']);
  assert.ok(all.every(p => p.id === null && p.expires_on === null));
  assert.deepEqual(await review(owner), []);
});

test('a reminder appears 15 days before, turns red for the last 7, and cannot be marked as fine', async t => {
  const owner = await fleet(t);
  await ok(owner.post('/api/papers', PAPER));
  assert.deepEqual(await review(owner), []);

  await goTo(t, owner, '2026-01-16');
  const [item] = await review(owner);
  assert.deepEqual([item.group, item.title, item.text, item.red, item.fix.href], [5, 'Truck 1', 'Insurance expires on 31 Jan, in 15 days.', false, '/settings?renew=1']);
  await refused(owner.post('/api/review/check', { id: item.id, figures: item.figures, note: 'Fine' }), /cannot be marked as fine/);

  const says = async (day: string) => { await goTo(t, owner, day); const [i] = await review(owner); return [i.text, i.red]; };
  assert.deepEqual(await says('2026-01-24'), ['Insurance expires on 31 Jan, in 7 days.', true]);
  assert.deepEqual(await says('2026-01-30'), ['Insurance expires on 31 Jan, tomorrow.', true]);
  assert.deepEqual(await says('2026-01-31'), ['Insurance expires today.', true]);
  assert.deepEqual(await says('2026-02-01'), ['Insurance expired on 31 Jan, 1 day ago.', true]);
});

test('renewals come last, and move to the top once something has expired', async t => {
  const owner = await fleet(t, '2026-01-20');
  await ok(owner.post('/api/trips', { ...LOAD, freight: '900', freightOk: true, startedAt: '2026-01-19T08:00' }));
  await ok(owner.post('/api/papers', PAPER));
  await ok(owner.post('/api/papers', { ...PAPER, truckId: '2', kind: 'permit', expiresOn: '2026-01-25' }));
  const groups = async () => (await review(owner)).map(i => [i.group, i.title]);
  assert.deepEqual(await groups(), [[2, 'Truck 1'], [5, 'Truck 2'], [5, 'Truck 1']]);
  await goTo(t, owner, '2026-01-26');
  assert.deepEqual(await groups(), [[5, 'Truck 2'], [5, 'Truck 1'], [2, 'Truck 1']]);
});

test('a paper can be turned off, lose its date, or have its own days', async t => {
  const owner = await fleet(t, '2026-01-20');
  const { id } = await ok(owner.post('/api/papers', PAPER)), change = async (values: object) => { await ok(owner.put(`/api/papers/${id}`, { ...PAPER, ...values })); return (await review(owner)).map(i => i.red); };
  assert.deepEqual(await change({ active: undefined }), []);
  assert.deepEqual(await change({}), [false]);
  assert.deepEqual(await change({ expiresOn: '' }), []);
  assert.deepEqual(await change({ remindDays: '30', redDays: '12' }), [true]);
  assert.deepEqual(await change({ remindDays: '5', redDays: '2' }), []);
  const { remind_days, red_days } = await paper(owner);
  assert.deepEqual([remind_days, red_days], [5, 2]);
  assert.equal((await ok(owner.get(`/api/papers/${id}/history`))).length, 6);
});

test('another paper is added in the owner\'s words, once for each truck', async t => {
  const owner = await fleet(t, '2026-01-20'), licence = { ...PAPER, kind: 'other', what: 'Driver\'s licence' };
  await ok(owner.post('/api/papers', licence));
  await ok(owner.post('/api/papers', { ...licence, truckId: '2' }));
  assert.equal((await paper(owner)).name, 'Driver\'s licence');
  assert.equal((await review(owner))[0].text, 'Driver\'s licence expires on 31 Jan, in 11 days.');
  await refused(owner.post('/api/papers', { ...licence, what: 'driver\'s Licence' }), /already/);
  await ok(owner.post('/api/papers', PAPER));
  await refused(owner.post('/api/papers', PAPER), /already/);
});

test('a wrong paper is refused, and so is a form opened before the last change', async t => {
  const owner = await fleet(t);
  for (const [change, message] of [[{ truckId: '' }, /truck/], [{ truckId: '9' }, /truck/], [{ kind: 'visa' }, /which paper/], [{ kind: 'other', what: ' ' }, /which paper/], [{ expiresOn: '2026-02-30' }, /date/],
    [{ remindDays: '0' }, /days/], [{ remindDays: '5', redDays: '6' }, /red/]] as const) await refused(owner.post('/api/papers', { ...PAPER, ...change }), message);
  const { id } = await ok(owner.post('/api/papers', PAPER)), { version } = await paper(owner, id);
  await ok(owner.put(`/api/papers/${id}`, { ...PAPER, version, expiresOn: '2026-03-01' }));
  await refused(owner.put(`/api/papers/${id}`, { ...PAPER, version }), /has changed/);
  await refused(owner.put('/api/papers/99', PAPER), /not found/);
});

test('renewed takes a new date, clears the reminder and keeps the old date', async t => {
  const owner = await fleet(t, '2026-01-20');
  await ok(owner.post('/api/papers', PAPER));
  const renew = (expiresOn: string) => owner.post('/api/papers/1/renew', { expiresOn });
  await refused(renew(''), /new expiry date/);
  await refused(renew('2026-01-31'), /after the old one/);
  await ok(renew('2027-01-31'));
  assert.deepEqual([await review(owner), (await costs(owner)).length], [[], 0]);
  const [last] = await ok(owner.get('/api/papers/1/history'));
  assert.deepEqual([last.old_values, last.new_values, last.reason], [{ expires_on: '2026-01-31' }, { expires_on: '2027-01-31' }, 'Renewed']);

  // Long after it lapsed, a date that is over already is no renewal.
  await goTo(t, owner, '2027-06-01');
  await refused(renew('2027-05-01'), /already over/);
  await refused(owner.post('/api/papers/9/renew', { expiresOn: '2028-01-01' }), /not found/);
});

test('the cost of a renewal is saved as a yearly cost from the day after the old date', async t => {
  const owner = await fleet(t, '2026-01-20');
  await ok(owner.post('/api/papers', PAPER));
  await refused(owner.post('/api/papers/1/renew', { expiresOn: '2027-01-31', cost: 'lots' }), /cost in rupees/);
  assert.equal((await paper(owner)).expires_on, '2026-01-31');
  await ok(owner.post('/api/papers/1/renew', { expiresOn: '2027-01-31', cost: '60000' }));
  const [cost] = await costs(owner);
  assert.deepEqual([cost.truck_id, cost.name, cost.every, cost.amount, cost.starts_on, cost.ends_on, cost.paid_on, cost.per_month], [1, 'Insurance', 'period', 6000000, '2026-02-01', '2027-01-31', '2026-01-20', 500000]);
});

test('a cost that is saved already is not added twice, but the paper is still renewed', async t => {
  const owner = await fleet(t, '2026-01-20'), renewal = { expiresOn: '2027-01-31', cost: '60000' };
  await ok(owner.post('/api/papers', PAPER));
  await ok(owner.post('/api/costs', { belongs: '1', kind: 'insurance', amount: '60000', every: 'period', startsOn: '2026-02-01', endsOn: '2027-01-31' }));
  const res = await owner.post('/api/papers/1/renew', renewal);
  assert.deepEqual([res.status, res.json.key, res.json.leaveKey], [409, 'notSame', 'sameCost']);
  assert.equal((await paper(owner)).expires_on, '2026-01-31');
  await ok(owner.post('/api/papers/1/renew', { ...renewal, sameCost: true }));
  assert.deepEqual([(await paper(owner)).expires_on, (await costs(owner)).length], ['2027-01-31', 1]);
});

test('a renewal typed in late counts from the day it was renewed', async t => {
  const owner = await fleet(t, '2026-02-20'), dates = async () => { const c = (await costs(owner)).at(-1); return [c.starts_on, c.paid_on]; };
  const renewed = async (kind: string, renewedOn: string) => { const { id } = await ok(owner.post('/api/papers', { ...PAPER, kind })); return owner.post(`/api/papers/${id}/renew`, { expiresOn: '2027-01-31', cost: '60000', renewedOn }); };
  await ok(renewed('insurance', '2026-01-28')); // in time, so nothing is left uncovered
  assert.deepEqual(await dates(), ['2026-02-01', '2026-01-28']);
  await ok(renewed('permit', '2026-02-10')); // ten days too late
  assert.deepEqual(await dates(), ['2026-02-10', null]);
  await refused(renewed('plan', '2026-02-21'), /in the future/);
});

test('two papers at the same price are two costs, and editing one keeps its name', async t => {
  const owner = await fleet(t, '2026-01-20'), renewal = { expiresOn: '2027-01-31', cost: '700' };
  for (const kind of ['fitness', 'pollution']) { const { id } = await ok(owner.post('/api/papers', { ...PAPER, kind })); await ok(owner.post(`/api/papers/${id}/renew`, renewal)); }
  const [fitness] = await costs(owner), form = { belongs: '1', kind: 'certificates', every: 'period', startsOn: '2026-02-01', endsOn: '2027-01-31' };
  await ok(owner.put(`/api/costs/${fitness.id}`, { ...form, amount: '800' }));
  assert.deepEqual((await costs(owner)).map(c => [c.name, c.amount]), [['Fitness certificate', 80000], ['Pollution certificate', 70000]]);
  // One typed in by hand does not say which paper it is for, so it is asked about.
  await asked(owner.post('/api/costs', { ...form, amount: '700' }), /Pollution certificate of ₹700 is already saved/);
});

test('each kind of paper adds its cost under a name the owner knows', async t => {
  const owner = await fleet(t, '2026-03-05'), names: string[] = [];
  for (const [kind, what] of [['permit'], ['fitness'], ['pollution'], ['cylinder'], ['tax'], ['plan'], ['other', 'Driver\'s licence']]) {
    const { id } = await ok(owner.post('/api/papers', { ...PAPER, kind, what }));
    await ok(owner.post(`/api/papers/${id}/renew`, { expiresOn: '2027-03-04', cost: String(1000 + id) }));
    const cost = (await costs(owner)).at(-1);
    names.push(cost.name);
    assert.deepEqual([cost.starts_on, cost.paid_on], ['2026-03-05', null]); // it had lapsed, so it covers from today
  }
  assert.deepEqual(names, ['Permit', 'Fitness certificate', 'Pollution certificate', 'CNG cylinder test', 'Road tax', 'Fleet Edge plan', 'Driver\'s licence']);
});

test('starting a trip with an expired paper warns, and can go on', async t => {
  const owner = await fleet(t, '2026-01-31');
  await ok(owner.post('/api/papers', PAPER));
  await ok(owner.post('/api/papers', { ...PAPER, kind: 'permit', expiresOn: '2026-01-15' }));
  await ok(owner.post('/api/papers', { ...PAPER, kind: 'tax', expiresOn: '2026-01-15', active: undefined }));
  const trip = { ...LOAD, startedAt: '2026-01-30T08:00' };
  assert.equal(await asked(owner.post('/api/trips', trip), /^Permit expired\. Start the trip\?$/), 'papersOk');
  await goTo(t, owner, '2026-02-01');
  await asked(owner.post('/api/trips', trip), /^Insurance and Permit expired\. Start the trip\?$/);
  assert.equal((await ok(owner.get('/api/trips'))).trips.length, 0);
  // A trip that is over already is only being written down, and the other truck's papers are fine.
  await ok(owner.post('/api/trips', { ...trip, startedAt: '2026-01-20T08:00', endedAt: '2026-01-22T08:00' }));
  await ok(owner.post('/api/trips', { ...trip, truckId: '2' }));
  await ok(owner.post('/api/trips', { ...trip, papersOk: true }));
});

test('moving a running trip to a truck with an expired paper warns too', async t => {
  const owner = await fleet(t, '2026-02-01'), trip = { ...LOAD, startedAt: '2026-01-30T08:00' };
  await ok(owner.post('/api/papers', PAPER));
  await ok(owner.post('/api/trips', { ...trip, truckId: '2' }));
  await ok(owner.put('/api/trips/1', { ...trip, truckId: '2', to: 'Town C' }));
  assert.equal(await asked(owner.put('/api/trips/1', trip), /^Insurance expired\. Use this truck\?$/), 'papersOk');
  await ok(owner.put('/api/trips/1', { ...trip, papersOk: true }));
  await ok(owner.put('/api/trips/1', { ...trip, to: 'Town D' }));
});
