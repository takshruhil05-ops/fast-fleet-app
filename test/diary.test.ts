import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { asked, loggedIn, madeUpPhoto, ok, refused, type Visitor } from './helpers.ts';

const LOAD = { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000', feeKept: 'on', startedAt: '2026-01-05T08:00' };
const load = async (owner: Visitor) => (await owner.get('/api/expenses')).json;

/** Truck 1 ran trip 1 and then trip 2, both with Driver A. Returns a helper that writes a diary line. */
async function fleet(t: TestContext) {
  const owner = await loggedIn(t);
  await ok(owner.post('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG' }));
  await ok(owner.post('/api/drivers', { name: 'Driver A', truckId: '1' }));
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: '2026-01-07T18:30' }));
  await ok(owner.post('/api/trips', { ...LOAD, from: 'Town B', to: 'Town C', startedAt: '2026-01-07T18:30' }));
  const { categories } = await load(owner);
  const line = (name: string, amount: number | string, words = '', more = {}) => ({
    what: ['freight', 'fuel', 'owner'].includes(name) ? name : String(categories.find((c: any) => c.name === name).id), amount: String(amount), words, ...more });
  return { owner, line };
}

test('a diary page saves each line as the driver\'s cash, with both totals and their difference', async t => {
  const { owner, line } = await fleet(t);
  await ok(owner.post('/api/diary', { tripId: '1', writtenTotal: '1716', lines: [
    line('Loading', 100, 'loading'), line('Border / en-route', 200, 'border WB'), line('Border / en-route', 200, 'बिहार'), line('Border / en-route', 100),
    line('Bulbs', 1010, 'headlight bulb 5', { unclear: true }), line('Unloading', 100), { what: '', amount: '', words: '' }
  ] }));
  const { pages: [page], expenses } = await load(owner);
  assert.deepEqual([page.totals.total, page.written_total, page.totals.difference, page.driver_id, page.written_on], [1710_00, 1716_00, 6_00, 1, '2026-01-07']);
  assert.deepEqual(page.lines.map((l: any) => l.words ?? ''), ['loading', 'border WB', 'बिहार', '', 'headlight bulb 5', '']);
  assert.equal(expenses.length, 6);
  const bulbs = expenses.find((e: any) => e.amount === 1010_00);
  assert.deepEqual([bulbs.unclear, bulbs.trip_id, bulbs.payments[0].paid_by, bulbs.payments[0].driver_id, bulbs.left], [true, 1, 'driver', 1, 0]);
  assert.equal(expenses.filter((e: any) => e.no_receipt).length, 3);
});

test('any line can go to another trip, when typed or later, and the page totals stay', async t => {
  const { owner, line } = await fleet(t);
  const lines = [line('Loading', 100), line('Parking', 400, 'parking', { tripId: '2' }), line('Mechanic and repair', 150)];
  await ok(owner.post('/api/diary', { tripId: '1', writtenTotal: '650', lines }));
  const costs = async () => (await owner.get('/api/trips')).json.trips.map((x: any) => [x.id, x.costs]).sort();
  assert.deepEqual(await costs(), [[1, 100_00], [2, 400_00]]);
  const [page] = (await load(owner)).pages;
  await ok(owner.put('/api/diary/1', { tripId: '1', writtenTotal: '650', lines: lines.map((l, i) => ({ ...l, id: page.lines[i].id, tripId: i === 0 ? '2' : '1' })) }));
  assert.deepEqual(await costs(), [[1, 400_00], [2, 100_00]]);
  const [after] = (await load(owner)).pages;
  assert.deepEqual([after.totals.total, after.totals.difference, after.totals.truck], [650_00, 0, 150_00]);
  assert.deepEqual((await owner.get(`/api/expenses/${page.lines[0].expense_id}/history`)).json[0].old_values, { trip_id: 1 });
});

test('editing a page changes its lines without adding them again', async t => {
  const { owner, line } = await fleet(t);
  await ok(owner.post('/api/diary', { tripId: '1', lines: [line('Loading', 100), line('Rope', 275)] }));
  const [page] = (await load(owner)).pages, [a, b] = page.lines;
  await ok(owner.put('/api/diary/1', { tripId: '1', lines: [{ ...line('Dala charge', 120), id: a.id }, { ...line('Rope', 0), id: b.id }, line('Guard', 400)] }));
  const { expenses, pages: [after] } = await load(owner);
  assert.deepEqual(expenses.map((e: any) => [e.amount, e.payments[0].amount]).sort((x: any, y: any) => x[0] - y[0]), [[0, 0], [120_00, 120_00], [400_00, 400_00]]);
  assert.equal(after.totals.total, 520_00);
  await refused(owner.put('/api/diary/1', { tripId: '1', lines: [{ ...line('Rope', 5), id: 999 }] }), /changed/);
});

test('freight the driver collected becomes a receipt, or links to the saved one', async t => {
  const { owner, line } = await fleet(t);
  await ok(owner.post('/api/receipts', { tripId: '1', amount: '6000', receivedBy: 'driver', receivedOn: '2026-01-05' }));
  const page = { tripId: '1', lines: [line('freight', 6000, 'bhada advance')] };
  await asked(owner.post('/api/diary', page), /₹6,000.*same one/);
  await ok(owner.post('/api/diary', { ...page, 'sameFreight0': true }));
  const receipts = async () => (await owner.get('/api/trips')).json.trips.find((x: any) => x.id === 1).receipts;
  assert.equal((await receipts()).length, 1);
  await ok(owner.post('/api/diary', { tripId: '1', lines: [line('freight', 2500, 'bhada')] }));
  assert.deepEqual((await receipts()).map((r: any) => [r.amount, r.received_by]), [[6000_00, 'driver'], [2500_00, 'driver']]);
  const { expenses, pages } = await load(owner);
  assert.equal(expenses.length, 0);
  assert.equal(pages[0].totals.total, 0);
});

test('fuel and the owner\'s money are kept on the page but never become expenses', async t => {
  const { owner, line } = await fleet(t);
  await ok(owner.post('/api/diary', { tripId: '1', writtenTotal: '100', lines: [line('Bilty', 100), line('fuel', 5568, 'CNG'), line('owner', 1000, 'bheja')] }));
  const { expenses, pages: [page] } = await load(owner);
  assert.equal(expenses.length, 1);
  assert.deepEqual([page.totals.fuel, page.totals.received, page.totals.difference], [5568_00, 1000_00, 0]);
});

test('a page photographed on the phone can be saved now and typed later', async t => {
  const { owner, line } = await fleet(t), { hash, source } = await ok(owner.photo(madeUpPhoto('diary')));
  await refused(owner.post('/api/diary', { tripId: '1', lines: [] }), /at least one line/);
  const { id } = await ok(owner.post('/api/diary', { tripId: '1', lines: [], photos: [{ hash, source }] }));
  await ok(owner.put(`/api/diary/${id}`, { tripId: '1', lines: [line('Loading', 100)] }));
  const [page] = (await load(owner)).pages;
  assert.deepEqual([page.photos.length, page.lines.length], [1, 1]);
  const { used } = await ok(owner.photo(madeUpPhoto('diary'), source));
  assert.match(used[0], /Diary page.*Town A to Town B/);
});

test('a page or line that is already saved is asked about', async t => {
  const { owner, line } = await fleet(t), page = { tripId: '1', lines: [line('Loading', 100), line('Rope', 275)] };
  await ok(owner.post('/api/diary', page));
  await ok(owner.post('/api/diary', { ...page, [await asked(owner.post('/api/diary', page), /same page/)]: true }));
  await ok(owner.post('/api/expenses', { truckId: '1', tripId: '1', categoryId: line('Guard', 1).what, amount: '400', paidBy: 'driver', spentOn: '2026-01-06' }));
  const guard = { tripId: '1', lines: [line('Guard', 400)] };
  await ok(owner.post('/api/diary', { ...guard, [await asked(owner.post('/api/diary', guard), /Guard.*₹400/)]: true }));
});

test('a wrong line is refused by its number, and nothing on the page is saved', async t => {
  const { owner, line } = await fleet(t), good = line('Loading', 100);
  for (const [bad, message] of [
    [{ ...good, what: '' }, /Line 2: .*what/], [{ ...good, amount: '' }, /Line 2: .*amount/], [{ ...good, amount: 'abc' }, /Line 2: .*amount/], [{ ...good, tripId: '99' }, /Line 2: .*trip/], [{ ...good, what: '999' }, /Line 2: .*category/]
  ] as const) await refused(owner.post('/api/diary', { tripId: '1', lines: [good, bad] }), message);
  await refused(owner.post('/api/diary', { tripId: '', lines: [good] }), /trip/);
  const { pages, expenses } = await load(owner);
  assert.deepEqual([pages, expenses], [[], []]);
});

test('an expense corrected to another truck with no trip stays there when its page is saved again', async t => {
  const { owner, line } = await fleet(t);
  await ok(owner.post('/api/trucks', { name: 'Truck 2', registration: 'HR00T0002', fuel: 'CNG' }));
  await ok(owner.post('/api/diary', { tripId: '1', lines: [line('Parts', 100)] }));
  await ok(owner.put('/api/expenses/1', { truckId: '2', tripId: '', categoryId: line('Parts', 1).what, amount: '100', paidBy: 'driver', driverId: '1' }));
  const [page] = (await load(owner)).pages;
  await ok(owner.put('/api/diary/1', { tripId: '1', writtenTotal: '100', lines: [{ ...line('Parts', 120), id: page.lines[0].id, tripId: 'none' }] }));
  const [saved] = (await load(owner)).expenses;
  assert.deepEqual([saved.truck_id, saved.trip_id, saved.amount], [2, null, 120_00]);
  await refused(owner.post('/api/diary', { tripId: '1', lines: [line('Parts', 5, '', { tripId: 'none' })] }), /trip/);
});

test('a page form opened before one of its expenses was corrected cannot undo the correction', async t => {
  const { owner, line } = await fleet(t);
  await ok(owner.post('/api/diary', { tripId: '1', lines: [line('Parts', 100)] }));
  const [page] = (await load(owner)).pages, edit = { tripId: '1', lines: [{ ...line('Parts', 100), id: page.lines[0].id }] };
  await ok(owner.put('/api/expenses/1', { truckId: '1', categoryId: line('Parts', 1).what, amount: '150', paidBy: 'driver' }));
  await refused(owner.put('/api/diary/1', { ...edit, version: page.version }), /changed since/);
  await ok(owner.put('/api/diary/1', { ...edit, version: (await load(owner)).pages[0].version }));
});

test('a page typed twice is asked about when it was photographed first, and when it has a line more', async t => {
  const { owner, line } = await fleet(t), { hash, source } = await ok(owner.photo(madeUpPhoto('diary'))), lines = [line('Loading', 100), line('Rope', 275)];
  await ok(owner.post('/api/diary', { tripId: '1', lines }));
  const { id } = await ok(owner.post('/api/diary', { tripId: '1', lines: [], photos: [{ hash, source }] }));
  await asked(owner.put(`/api/diary/${id}`, { tripId: '1', lines }), /same page/);
  await asked(owner.post('/api/diary', { tripId: '1', lines: [...lines, line('Guard', 400)] }), /same page/);
});

test('each line that looks saved already is asked about on its own', async t => {
  const { owner, line } = await fleet(t);
  for (const [name, amount] of [['Guard', '400'], ['Rope', '275']] as const)
    await ok(owner.post('/api/expenses', { truckId: '1', tripId: '1', categoryId: line(name, 1).what, amount, paidBy: 'driver', spentOn: '2026-01-06' }));
  const page = { tripId: '1', lines: [line('Guard', 400), line('Rope', 275)] };
  const first = await asked(owner.post('/api/diary', page), /Line 1.*Guard/);
  const second = await asked(owner.post('/api/diary', { ...page, [first]: true }), /Line 2.*Rope/);
  await ok(owner.post('/api/diary', { ...page, [first]: true, [second]: true }));
});

test('taking out a line that was linked to a saved receipt leaves the receipt alone', async t => {
  const { owner, line } = await fleet(t), receipts = async () => (await owner.get('/api/trips')).json.trips.find((x: any) => x.id === 1).receipts.map((r: any) => r.amount);
  await ok(owner.post('/api/receipts', { tripId: '1', amount: '6000', receivedBy: 'driver', receivedOn: '2026-01-05' }));
  await ok(owner.post('/api/diary', { tripId: '1', lines: [line('freight', 6000)], sameFreight0: true }));
  await ok(owner.post('/api/diary', { tripId: '1', lines: [line('freight', 700)] }));
  const pages = (await load(owner)).pages;
  for (const page of pages) await ok(owner.put(`/api/diary/${page.id}`, { tripId: '1', lines: [{ ...line('freight', 0), id: page.lines[0].id }] }));
  assert.deepEqual(await receipts(), [6000_00, 0], 'only the receipt the diary itself added is taken out');
  assert.deepEqual((await load(owner)).pages.map((p: any) => p.totals.received), [0, 0]);
});
