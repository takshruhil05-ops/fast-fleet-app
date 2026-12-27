import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { OWNER } from './helpers.ts';
import { screenTest } from './screens.ts';
import { statement, toll, topUp } from './statement.ts';

async function openTrips(page: Page, url: string) {
  const send = (path: string, data: object) => page.request.post(url + path, { data, headers: { 'x-fast-fleet': '1' } });
  await send('/api/setup', OWNER);
  await send('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG' });
  await send('/api/trucks', { name: 'Truck 2', registration: 'HR00T0002', fuel: 'CNG' });
  await send('/api/drivers', { name: 'Driver A', truckId: '1' });
  await page.goto(url + '/trips');
  return send;
}
const LOAD = { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000', feeKept: 'on', startedAt: '2026-01-05T08:00' };

screenTest('a trip is started, unloaded and paid, and what is still due is right at each step', async ({ page, url, size, look }) => {
  await openTrips(page, url);
  const form = page.getByRole('dialog'), save = form.getByRole('button', { name: 'Save' });
  await look('trips-empty');
  await page.getByRole('button', { name: 'New trip' }).first().click();
  await form.getByLabel('Truck 1').check();
  await form.getByLabel('From').fill('Town A');
  await form.getByLabel('To', { exact: true }).fill('Town B');
  await form.getByLabel('FR8').check();
  await form.getByLabel(/Full freight/).fill('32000');
  if (size === 'phone') await form.getByText('More details').click();
  assert.equal(await form.getByLabel('Platform fee', { exact: true }).inputValue(), '1120');
  assert.equal(await form.getByLabel('Driver').locator('option:checked').innerText(), 'Driver A');
  await form.getByLabel('Raaho').check();
  assert.equal(await form.getByLabel('Platform fee', { exact: true }).inputValue(), '99');
  await form.getByLabel('FR8').check();
  assert.equal(await form.getByLabel('GST amount').isVisible(), false);
  await form.getByLabel('This trip has GST or TDS').check();
  await form.getByLabel('GST amount').waitFor();
  await form.getByLabel('This trip has GST or TDS').uncheck();
  assert.equal(await form.getByLabel('GST amount').isVisible(), false);
  await look('trips-new');
  await save.click();
  await page.getByText('Trip started: Town A to Town B.').waitFor();

  // Money can come before unloading.
  await page.getByRole('button', { name: /Truck 1.*To Town B/ }).waitFor();
  await look('trips-running');
  await page.getByRole('button', { name: 'Freight received' }).click();
  assert.equal(await form.getByLabel('Amount received').inputValue(), '30880');
  await form.getByLabel('Amount received').fill('19200');
  await form.getByText('after this ₹11,680').waitFor();
  await save.click();
  await page.getByText('Freight received is saved.').waitFor();
  await page.getByRole('button', { name: 'Trip money' }).click();
  await form.locator('.am', { hasText: 'To come ₹11,680' }).waitFor(); // only an unloaded trip has money due
  await form.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Unloading complete' }).click();
  await look('trips-unloading');
  await save.click();
  await page.getByText('Unloaded: Town A to Town B.').waitFor();
  await page.getByRole('button', { name: 'All trips' }).click();
  await look('trips-list');
  await page.getByRole('button', { name: /^Past trips/ }).click();
  await page.getByRole('button', { name: /Town A to Town B.*Truck 1.*\d things missing/ }).waitFor();
  await page.locator('.am', { hasText: 'Still due ₹11,680' }).waitFor();
  await look('trips-past');

  await page.getByRole('button', { name: 'Freight received' }).click();
  assert.equal(await form.getByLabel('Amount received').inputValue(), '11680');
  await form.getByLabel('Amount received').fill('11600');
  await form.getByText('₹80 is left.').waitFor();
  await form.getByLabel('Will never come').check();
  await save.click();
  await form.getByText('Enter the reason').waitFor();
  await form.getByLabel('Reason').fill('Rounded off');
  await look('trips-rest');
  await save.click();
  await page.locator('.am', { hasText: /Will never come ₹80 Rounded off/ }).waitFor();
  assert.equal(await page.getByText('Still due', { exact: true }).count(), 0);
  // A payment that comes on top of a settled trip can still be entered.
  await page.getByRole('button', { name: 'More' }).click();
  await look('trips-more');
  await page.getByRole('button', { name: 'Freight received' }).click();
  await form.getByLabel('Amount received').fill('500');
  await save.click();
  await form.getByText(/more than is due/).waitFor();
  await form.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('button', { name: 'History' }).click();
  await form.getByText('Written off: ₹0 → ₹80').waitFor();
  await form.getByText(/Ended: still running → /).waitFor();
});

screenTest('a trip is cancelled with its compensation and costs', async ({ page, url, look }) => {
  const send = await openTrips(page, url);
  await send('/api/trips', LOAD);
  await page.reload();
  const form = page.getByRole('dialog'), save = form.getByRole('button', { name: 'Save' });
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('button', { name: 'Cancel trip' }).click();
  await form.getByLabel('Where was the truck?').fill('Town D');
  await form.getByLabel(/Compensation/).fill('1000');
  await look('trips-cancel');
  await save.click();
  await page.getByText('Cancelled: Town A to Town B.').waitFor();
  await page.goto(url + '/trips?trip=1');
  await page.getByText(/cancelled at Town D/).waitFor();
  await page.getByRole('button', { name: 'Add expense' }).click();
  await form.getByLabel('What was it for?').fill('Empty run');
  await form.getByLabel('Full amount').fill('1168');
  await form.getByLabel('Not known').check();
  await form.getByText('Lowers the trip\'s profit.').waitFor();
  await save.click();
  await page.getByText('Expense saved: Empty run.').waitFor();
  await page.locator('.am', { hasText: /^Loss ₹168/ }).waitFor();
  await look('trips-cancelled');
  await page.getByRole('button', { name: 'New trip' }).click();
  await form.getByLabel('Truck 1').check();
  await form.getByText('Truck is at Town D since').waitFor();
});

screenTest('an entry that looks wrong is asked about, and a change asks again', async ({ page, url, look }) => {
  const send = await openTrips(page, url);
  await send('/api/trips', LOAD);
  await page.reload();
  const form = page.getByRole('dialog'), save = form.getByRole('button', { name: 'Save' });
  await page.getByRole('button', { name: 'Freight received' }).click();
  await form.getByLabel('Amount received').fill('40000');
  await save.click();
  await form.getByText('₹9,120 more than is due').waitFor();
  await look('trips-more-than-due');
  await form.getByRole('button', { name: 'No, change it' }).click();
  await form.getByLabel('Amount received').fill('50000');
  await save.click();
  await form.getByText('₹19,120 more than is due').waitFor();
  await form.getByRole('button', { name: 'Yes, save it' }).click();
  await page.getByRole('button', { name: 'Trip money' }).click();
  await form.locator('.am', { hasText: 'Extra received ₹19,120' }).waitFor();
  await form.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'New trip' }).click();
  await form.getByLabel('Truck 1').check();
  await form.getByLabel('From').fill('Town B');
  await form.getByLabel('To', { exact: true }).fill('Town C');
  await form.getByLabel('Transporter').check();
  await form.getByLabel(/Full freight/).fill('9000');
  await save.click();
  await form.getByText('Truck 1 is still on Town A to Town B. Finish that trip first.').waitFor();
});

screenTest('a saved trip can be edited, and typing the same values changes nothing', async ({ page, url, look }) => {
  const send = await openTrips(page, url);
  await send('/api/trips', { ...LOAD, tax: 'on', gst: '1600', dueTerms: '2026-02-01' });
  await send('/api/unloading', { truckId: '1', endedAt: '2026-01-07T18:30' });
  await page.goto(url + '/trips?trip=1');
  const form = page.getByRole('dialog'), save = form.getByRole('button', { name: 'Save' });
  const edit = async () => { await page.getByRole('button', { name: 'More' }).click(); await page.getByRole('button', { name: 'Edit trip' }).first().click(); };
  await page.getByText(/days overdue/).waitFor();
  await page.getByRole('button', { name: 'Mark as sent' }).click();
  assert.notEqual(await form.getByLabel('Sent on').inputValue(), '');
  await look('trips-proof');
  await save.click();
  await page.getByText('Delivery proof saved.').waitFor();
  assert.equal(await page.getByText('Delivery proof not sent').count(), 0);
  await edit();
  await look('trips-edit');
  await save.click();
  await page.getByText('Trip changed').waitFor();
  assert.equal((await (await page.request.get(url + '/api/trips/1/history')).json()).length, 3); // added, unloaded, proof
  await edit();
  await form.getByLabel(/Full freight/).fill('30000');
  await save.click();
  await page.locator('.am', { hasText: 'Still due ₹30,550' }).waitFor();
  await edit();
  await form.getByLabel('Truck 2').check();
  await save.click();
  await page.getByRole('button', { name: /Truck 2.*No driver/ }).waitFor();
});

screenTest('a trip shows its profit line by line, names what is missing, and is closed', async ({ page, url, look }) => {
  const send = await openTrips(page, url);
  await page.request.put(url + '/api/trucks/1/fuel-start', { data: { at: '2026-01-05T08:00', odometer: '1000', full: 'on', quantity: '100', price: '92.75', mileage: '8' }, headers: { 'x-fast-fleet': '1' } });
  await send('/api/trips', LOAD);
  await send('/api/receipts', { tripId: '1', amount: '30880', receivedBy: 'bank', receivedOn: '2026-01-09' });
  await page.reload();
  const form = page.getByRole('dialog'), save = form.getByRole('button', { name: 'Save' });
  const card = (text: string | RegExp) => page.locator('.am:visible', { hasText: text }).first().waitFor();
  await page.getByRole('button', { name: 'Trip money' }).click();
  await card('Costs so far ₹1,120');
  await form.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Unloading complete' }).click();
  await form.getByLabel('Unloaded on').fill('2026-01-07T18:30');
  await form.getByLabel(/Odometer/).fill('1640');
  await form.getByLabel(/Driver bhatta/).fill('1500');
  await save.click();
  await page.getByText('Unloaded: Town A to Town B.').waitFor();
  await page.goto(url + '/trips?trip=1');
  await page.getByText('Provisional', { exact: true }).waitFor();
  await page.getByText('Fuel cost may change at the next full refill.').waitFor();
  await page.getByRole('button', { name: 'Enter diary total' }).waitFor();
  await page.getByText('FASTag statement missing for 5 to 9 Jan').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Close trip' }).count(), 0);
  await look('trips-provisional');

  await send('/api/expenses', { diary: true, tripId: '1', amount: '1900' });
  await send('/api/statements', { csv: statement(toll({ at: '06-01-2026 10:00:00', id: '1', amount: 2600 }), topUp('7', '04-01-2026 09:00:00', 1000), topUp('8', '10-01-2026 09:00:00', 1000)) });
  await page.reload();
  for (const text of [/^Freight ₹32,000/, 'Platform fee ₹1,120', 'Fuel ₹7,420', 'Tolls ₹2,600', 'Diary total ₹1,900', 'Driver bhatta ₹1,500', /^Profit ₹17,460/]) await card(text);
  await look('trips-ready');
  await page.getByRole('button', { name: 'Close trip' }).click();
  await look('trips-close');
  await form.getByRole('button', { name: 'Close this trip' }).click();
  await page.getByText('Closed: Town A to Town B.').waitFor();
  await page.locator('main .is', { hasText: 'Closed' }).waitFor();
  await look('trips-closed');
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('button', { name: 'Edit trip' }).click();
  assert.equal(await form.getByLabel(/put back to Running/).count(), 0);
  await form.getByLabel(/Driver bhatta/).fill('1600');
  await form.getByLabel('Reason for the change').fill('Paid more');
  await save.click();
  await page.getByText('Trip changed').waitFor();
  await card(/^Profit ₹17,360/);
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('button', { name: 'History' }).click();
  await form.getByText('Trip profit: ₹17,460 → ₹17,360').waitFor();
});

screenTest('what a trip is missing is put right from its truck, and Add starts from the trip that is open', async ({ page, url, look }) => {
  const send = await openTrips(page, url);
  await send('/api/trips', { ...LOAD, truckId: '2' });
  await send('/api/unloading', { truckId: '2', endedAt: '2026-01-07T18:30', bhatta: '0' });
  await send('/api/expenses', { countsIn: 'truck', truckId: '2', what: 'Clutch repair', amount: '4000', paidBy: 'business', spentOn: '2026-01-06' });
  await page.goto(url + '/trips?truck=2');
  const form = page.getByRole('dialog'), more = page.getByRole('button', { name: 'More' }), close = form.getByRole('button', { name: 'Close' });
  await more.click();
  await look('trip-jobs');
  for (const job of ['Upload statement', 'Enter starting fuel', 'Mark idle']) await page.locator('.way .menu').getByRole('button', { name: job }).waitFor();
  await page.locator('.way .menu').getByRole('button', { name: 'Enter diary total' }).click();
  await form.getByLabel('Total from the diary').fill('900');
  await form.locator('[name=driverId]').selectOption({ index: 1 });
  await form.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Diary total saved: Town A to Town B.').waitFor();

  // A cost beside an unloaded trip is that trip's; the truck's own cost during it only shows there.
  await page.getByRole('button', { name: 'Trip money' }).click();
  await form.locator('.am', { hasText: 'Clutch repair ₹4,000' }).waitFor();
  await form.getByText('Truck costs, not in this trip').waitFor();
  await close.click();
  const add = async (name: string) => { await page.getByRole('button', { name: 'Add', exact: true }).click(); await form.getByRole('button', { name }).click(); };
  await add('Expense');
  assert.equal(await form.getByLabel('Trip', { exact: true }).first().isChecked(), true);
  await close.click();
  await add('Refill');
  assert.equal(await form.getByLabel('Truck 2').isChecked(), true);
  await close.click();
  await add('Freight received');
  assert.equal(await form.getByLabel('Amount received').inputValue(), '30880');
});
