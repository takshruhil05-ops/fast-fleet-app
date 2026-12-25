import { test } from 'node:test';
import assert from 'node:assert/strict';
import { busy } from './busy.ts';
import { loggedIn, ok, refused, startApp, type Visitor } from './helpers.ts';
import { calculate, readBook } from './read-xlsx.ts';

const RANGES = [['2026-01-01', '2026-01-31'], ['2025-12-01', '2025-12-31'], ['2026-02-01', '2026-02-04'], ['2026-01-03', '2026-01-03'], ['2026-01-10', '2026-01-25'], ['2026-01-29', '2026-02-02'], ['2025-12-01', '2026-02-04']] as const;

test('for any dates, the lines from profit to cash equal the bank money in minus out, to the paisa', async t => {
  const owner = await busy(t), cash = (from: string, to: string) => ok(owner.get(`/api/cash?from=${from}&to=${to}`));
  for (const [from, to] of RANGES) {
    const page = await cash(from, to), home = await ok(owner.get(`/api/home?from=${from}&to=${to}`));
    assert.equal(page.profit, home.profit);
    assert.equal(page.profit + page.steps.reduce((sum: number, s: any) => sum + s.amount, 0), page.money_in - page.money_out, `${from} to ${to}: ${JSON.stringify(page, null, 1)}`);
  }
  // In: freight 19,500, 24,600 and 23,400, and the refund of 1,200. Out: fuel 6,510, top-up 5,000, driver 15,000, loan 28,000, hosting 3,850, and expenses of 600, 5,000 and 1,000.01.
  const january = await cash('2026-01-01', '2026-01-31');
  assert.deepEqual([january.money_in / 100, january.money_out / 100], [68700, 64960.01]);
  assert.equal(january.held_by_drivers, 4000_00); // what driver 3 collected on the running trip
  // Driver 1 by 10 January: salary of 8,500 for half of December, bhatta 1,500 and diary 1,900, less freight of 5,000 and money sent of 15,000.
  assert.equal((await cash('2026-01-01', '2026-01-10')).held_by_drivers, 8100_00);
});

test('cash is refused for dates that cannot be right', async t => {
  const owner = await busy(t);
  await refused(owner.get('/api/cash?from=2026-02-03&to=2026-02-01'), /cannot be before/);
});

const PROFIT = 'Profit and loss', EXPENSES = 'Expenses', CASH = 'Cash and money due';
async function download(owner: Visitor, from: string, to: string) {
  const { status, headers, bytes } = await owner.file(`/api/report?from=${from}&to=${to}`);
  assert.equal(status, 200);
  assert.equal(headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(headers.get('content-disposition'), `attachment; filename="Fast Fleet ${from} to ${to}.xlsx"`);
  return readBook(bytes);
}
const near = (actual: unknown, paise: number, what: string) => { assert.equal(typeof actual, 'number', what); assert.ok(Math.abs(actual as number - paise / 100) < 0.001, `${what}: ${actual} is not ${paise / 100}`); };

test('the Excel file has three sheets whose totals are live and match the app, for any dates', async t => {
  const owner = await busy(t);
  for (const [from, to] of RANGES) {
    const book = await download(owner, from, to), home = await ok(owner.get(`/api/home?from=${from}&to=${to}`)), cash = await ok(owner.get(`/api/cash?from=${from}&to=${to}`));
    assert.deepEqual([...book.keys()], [PROFIT, EXPENSES, CASH]);
    // What each formula was saved with is what it comes to.
    let formulas = 0;
    for (const [name, sheet] of book) for (const [cell, { value, formula }] of sheet.cells) if (formula !== null) {
      const now = calculate(book, name, cell);
      formulas++;
      if (typeof value === 'number') near(now, value * 100, `${from} ${name} ${cell} =${formula}`); else assert.equal(now, value, `${name} ${cell} =${formula}`);
    }
    assert.ok(formulas > 20);
    const live = (sheet: string, first: string, column: string) => calculate(book, sheet, `${column}${book.get(sheet)!.find(first)}`);
    for (const k of home.trucks) { near(live(PROFIT, k.name, 'D'), k.trip_profit, 'trip profit'); near(live(PROFIT, k.name, 'F'), k.profit, 'truck profit'); }
    near(live(PROFIT, 'All trucks', 'F'), home.profit, 'profit');
    assert.equal(live(PROFIT, 'All trucks', 'B'), home.trips_done);
    near(live(CASH, 'Total still due', 'B'), home.due, 'still due');
    near(live(CASH, 'Cash added to the bank', 'B'), cash.money_in - cash.money_out, 'cash');
    near(live(CASH, 'All money', 'B'), cash.money_in, 'money in');
    near(live(CASH, 'All money', 'C'), cash.money_out, 'money out');
    assert.equal(live(CASH, 'Money in minus money out', 'C'), 'Matches');
  }
});

test('the sheets say what the owner entered, for January', async t => {
  const owner = await busy(t), book = await download(owner, '2026-01-01', '2026-01-31'), profit = book.get(PROFIT)!, expenses = book.get(EXPENSES)!, cash = book.get(CASH)!;
  const table = (sheet: typeof profit, first: string) => { const top = sheet.rows.findIndex(r => r?.[0] === first && r.length > 3 && r[1] !== 'Trips'), [head, ...rest] = sheet.rows.slice(top); const end = rest.findIndex(r => !r); return rest.slice(0, end < 0 ? rest.length : end).map(r => Object.fromEntries(head!.map((h, i) => [h, r[i] ?? null]))); };

  const [trip1, trip2, trip3] = table(profit, 'Truck');
  assert.deepEqual(trip1, {
    Truck: 'Truck 1', 'Trip no.': 1, Unloaded: 46025, From: 'Town A', To: 'Town B', Source: 'FR8', Freight: 32000, 'Platform fee': 1120, Fuel: 7440, Tolls: 2500, 'Diary total': 1900, 'Other trip expenses': 450.5, Bhatta: 1500,
    'Extras less deductions': 500, 'Written off': 0, 'Trip profit': 17589.5, Status: trip1!.Status, 'Fuel figure': 'Estimated', GST: 1600, TDS: 320
  });
  assert.match(String(trip1!.Status), /^Provisional/);
  assert.deepEqual([trip2!.From, trip2!['Platform fee'], trip2!['Written off'], trip2!.Bhatta], ['Town C & D', 99, 500, 1200]);
  assert.deepEqual([trip3!.Status, trip3!.To, trip3!.Freight], ['Cancelled', 'Town E', 1000]);
  const running = profit.rows[profit.find('Still running, not counted above') + 1]!;
  assert.deepEqual(running.slice(0, 8), ['Truck 3', 5, 46052, 'Town A', 'Town G', 'FR8', 39000, 1365]);

  const list = table(expenses, 'Date'), entry = (what: string) => list.find(e => e['What for'] === what)!;
  assert.deepEqual(entry('=Clutch "repair"'), { Date: 46042, Group: 'Truck', Truck: 'Truck 2', Driver: 'Driver 2', 'Trip no.': null, Route: null, 'What for': '=Clutch "repair"', Amount: 18500, 'Paid by': 'Business and driver, part not paid' });
  assert.deepEqual(entry('Tarpaulin'), { Date: 46021, Group: 'Trip', Truck: 'Truck 1', Driver: 'Driver 1', 'Trip no.': 1, Route: 'Town A to Town B', 'What for': 'Tarpaulin', Amount: 450.5, 'Paid by': 'Business' });
  assert.equal(entry('Accountant')['Paid by'], 'Not paid');
  assert.equal(entry('Loading'), undefined); // its trip counts in February
  assert.deepEqual([entry('Hosting').Truck, entry('Hosting').Amount, entry('Loan instalment').Group], ['All trucks', 3850, 'Monthly']);

  const driver = cash.rows[cash.find('Driver 1') - 1]!; // owed on 1 January, bhatta, salary, paid in cash, sent, freight collected, owed on 31 January
  assert.deepEqual(driver.slice(1), [8500, 1500, 15500, 1900, 15000, 5000, 7400]);
  const due = cash.rows[cash.find('Town A to Town F') - 1]!;
  assert.deepEqual(due.slice(1), [14965, 'Not set', 'Proof not sent', 'FR8', 'Truck 1', 4]);
});

test('money collected on a trip without a driver counts as held by drivers', async t => {
  const owner = await busy(t);
  await ok(owner.post('/api/trips', { truckId: '2', driverId: '', from: 'Town A', to: 'Town B', source: 'FR8', freight: '30000', startedAt: '2026-02-01T08:00' }));
  await ok(owner.post('/api/receipts', { tripId: '6', amount: '20000', receivedBy: 'driver', receivedOn: '2026-02-02' }));
  assert.equal((await ok(owner.get('/api/cash?from=2026-02-02&to=2026-02-02'))).held_by_drivers, 24000_00);
});

test('truck names that Excel could mix up keep their own totals', async t => {
  const owner = await loggedIn(t), names = ['07', '7', 'R*', 'Raja', '<>x'];
  for (const [i, name] of names.entries()) {
    await ok(owner.post('/api/trucks', { name, registration: `HR00T000${i}`, fuel: 'CNG' }));
    await ok(owner.post('/api/expenses', { countsIn: 'truck', truckId: String(i + 1), what: 'Tyre', amount: String(100 * (i + 1)), paidBy: 'business', spentOn: '2026-01-20' }));
  }
  const book = await download(owner, '2026-01-01', '2026-01-31'), sheet = book.get(PROFIT)!;
  assert.deepEqual(names.map(name => calculate(book, PROFIT, `F${sheet.find(name)}`)), [-100, -200, -300, -400, -500]);
});

test('GST and TDS columns stay away until a trip has them, and an empty business still gives a file', async t => {
  const empty = await download(await loggedIn(t), '2026-01-01', '2026-01-31');
  assert.equal([...empty.get(PROFIT)!.cells.values()].some(c => c.value === 'GST' || c.value === 'TDS'), false);
  assert.equal(empty.get(CASH)!.at(`C${empty.get(CASH)!.find('Money in minus money out')}`), 'Matches');
});

test('nobody downloads the file without a login', async t => {
  const stranger = (await startApp(t)).visitor();
  assert.equal((await stranger.file('/api/report')).status, 401);
});
