import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { OWNER } from './helpers.ts';
import { screenTest } from './screens.ts';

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
  await page.getByRole('button', { name: 'New trip' }).click();
  await form.getByLabel('Truck').selectOption('Truck 1');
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
  await page.getByRole('button', { name: /Town A to Town B/ }).click();
  await look('trips-running');
  await form.getByRole('button', { name: 'Freight received' }).click();
  assert.equal(await form.getByLabel('Amount received').inputValue(), '30880');
  await form.getByLabel('Amount received').fill('19200');
  await form.getByText('After: ₹11,680').waitFor();
  await save.click();
  await page.getByText('Freight received is saved.').waitFor();

  await page.getByRole('button', { name: 'Unloading complete' }).click();
  await look('trips-unloading');
  await save.click();
  await page.getByText('Unloaded: Town A to Town B.').waitFor();
  await page.getByRole('heading', { name: 'Money still due ₹11,680' }).waitFor();
  await look('trips-list');

  await page.getByRole('button', { name: 'Freight received' }).click();
  await form.getByLabel('Trip').selectOption({ index: 1 });
  await form.getByLabel('Amount received').fill('11600');
  await form.getByText('₹80 is left. What happens to it?').waitFor();
  await form.getByLabel('Will never come').check();
  await save.click();
  await form.getByText('Enter the reason').waitFor();
  await form.getByLabel('Reason').fill('Rounded off');
  await look('trips-rest');
  await save.click();
  await page.getByText('Nothing is due').waitFor();
  await page.getByRole('button', { name: /Town A to Town B.*Fully settled/ }).click();
  await form.getByText('Written off').waitFor();
  await form.getByText('Still due', { exact: true }).waitFor();
  await look('trips-details');
  await form.getByText('Change history').click();
  await form.getByText('Written off: ₹0 → ₹80').waitFor();
  await form.getByText(/Ended: still running → /).waitFor();
});

screenTest('a trip is cancelled with its compensation and costs', async ({ page, url, look }) => {
  const send = await openTrips(page, url);
  await send('/api/trips', LOAD);
  await page.reload();
  const form = page.getByRole('dialog'), save = form.getByRole('button', { name: 'Save' });
  await page.getByRole('button', { name: /Town A to Town B/ }).click();
  await form.getByRole('button', { name: 'Cancel trip' }).click();
  await form.getByLabel('Where was the truck?').fill('Town D');
  await form.getByLabel(/Compensation/).fill('1000');
  await look('trips-cancel');
  await save.click();
  await page.getByText('Cancelled: Town A to Town B.').waitFor();
  const open = async () => { await page.locator('summary', { hasText: 'Cancelled' }).click(); await page.getByRole('button', { name: /Town A to Town B.*cancelled/ }).click(); };
  await open();
  await form.getByRole('link', { name: 'Add expense' }).click();
  await form.getByLabel('What was it for?').fill('Empty run');
  await form.getByLabel('Full amount').fill('1168');
  await form.getByLabel('Not known').check();
  await form.getByText('Lowers the profit of the trip Town A to Town B.').waitFor();
  await save.click();
  await page.getByText('Expense saved: Empty run.').waitFor();
  await page.getByRole('link', { name: 'Trips' }).click();
  await open();
  await form.getByText('−₹168').waitFor();
  await look('trips-cancelled');
  await form.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'New trip' }).click();
  await form.getByLabel('Truck').selectOption('Truck 1');
  await form.getByText('The truck starts from Town D').waitFor();
});

screenTest('an entry that looks wrong is asked about, and a change asks again', async ({ page, url, look }) => {
  const send = await openTrips(page, url);
  await send('/api/trips', LOAD);
  await page.reload();
  const form = page.getByRole('dialog'), save = form.getByRole('button', { name: 'Save' });
  await page.getByRole('button', { name: 'Freight received' }).click();
  await form.getByLabel('Trip').selectOption({ index: 1 });
  await form.getByLabel('Amount received').fill('40000');
  await save.click();
  await form.getByText('₹9,120 more than is due').waitFor();
  await look('trips-more-than-due');
  await form.getByRole('button', { name: 'No, change it' }).click();
  await form.getByLabel('Amount received').fill('50000');
  await save.click();
  await form.getByText('₹19,120 more than is due').waitFor();
  await form.getByRole('button', { name: 'Yes, save it' }).click();
  await page.getByRole('button', { name: /₹19,120 received beyond what is due/ }).waitFor();

  await page.getByRole('button', { name: 'New trip' }).click();
  await form.getByLabel('Truck').selectOption('1');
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
  await page.reload();
  const form = page.getByRole('dialog'), save = form.getByRole('button', { name: 'Save' });
  const edit = async () => { await page.getByRole('button', { name: /Town A to Town B.*unloaded/ }).click(); await form.getByRole('button', { name: 'Edit trip' }).click(); };
  await page.getByText(/days overdue/).waitFor();
  await page.getByText('Delivery proof not sent').first().waitFor();
  await edit();
  await look('trips-edit');
  await save.click();
  await page.getByText('Trip changed').waitFor();
  assert.equal((await (await page.request.get(url + '/api/trips/1/history')).json()).length, 2);
  await edit();
  await form.getByLabel(/Full freight/).fill('30000');
  await save.click();
  await page.getByRole('heading', { name: 'Money still due ₹30,550' }).waitFor();
  await edit();
  await form.getByLabel('Truck').selectOption('Truck 2');
  await save.click();
  await page.getByRole('button', { name: /Town A to Town B.*Truck 2, unloaded/ }).click();
  await form.getByText('driver none').waitFor();
});
