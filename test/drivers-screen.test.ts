import assert from 'node:assert/strict';
import { OWNER } from './helpers.ts';
import { screenTest } from './screens.ts';

screenTest('the owner sets driver pay, unloads a trip, sends money and sees every line of the balance', async ({ page, url, look }) => {
  const send = async (path: string, data: object) => { const res = await page.request.post(url + path, { data, headers: { 'x-fast-fleet': '1' } }); assert.equal(res.status(), 200, await res.text()); };
  const form = page.getByRole('dialog'), save = form.getByRole('button', { name: 'Save' });
  await send('/api/setup', OWNER);
  await send('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG' });
  await send('/api/drivers', { name: 'Driver A', truckId: '1' });
  await send('/api/trips', { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000', feeKept: 'on', startedAt: '2026-01-05T08:00' });
  await page.goto(url + '/expenses#drivers');
  await page.getByText('Salary not set in Settings').waitFor();

  await page.goto(url + '/settings');
  await page.getByRole('button', { name: /Truck 1.*HR00T0001/ }).click();
  await form.getByLabel('Driver bhatta per trip').fill('1500');
  await form.getByLabel('Driver salary per month').fill('15000');
  await look('settings-driver-pay');
  await save.click();
  await page.getByText('Saved.').waitFor();

  await page.goto(url + '/trips');
  await page.getByRole('button', { name: 'Unloading complete' }).click();
  assert.equal(await form.getByLabel('Driver bhatta').inputValue(), '1500');
  await form.getByLabel('Unloaded on').fill('2026-01-07T18:30');
  await save.click();
  await page.getByText('Unloaded: Town A to Town B.').waitFor();
  await send('/api/expenses', { countsIn: 'truck', truckId: '1', what: 'Clutch repair', amount: '15916', paidBy: 'driver', spentOn: '2026-01-08' });

  await page.goto(url + '/expenses#drivers');
  await page.getByRole('button', { name: 'Money to driver' }).click();
  await form.locator('[name=driverId]').selectOption('Driver A, Truck 1');
  await form.getByLabel('Amount sent').fill('20000');
  await form.getByText('Owed to driver now ₹17,416. After this: driver owes you ₹2,584.').waitFor();
  await form.getByLabel('Amount sent').fill('15000');
  await form.getByText('Owed to driver now ₹17,416. After this: ₹2,416.').waitFor();
  await look('driver-money');
  await save.click();
  await page.getByText('Money to driver saved: Driver A.').waitFor();
  await page.getByRole('button', { name: /Driver A.*Truck 1.*₹2,416.*Owed to driver/ }).scrollIntoViewIfNeeded();
  await look('driver-balances');

  await page.getByRole('button', { name: /Driver A.*₹2,416/ }).click();
  await form.getByRole('button', { name: /Bhatta.*Town A to Town B.*₹1,500.*Balance ₹1,500/ }).waitFor();
  await form.getByRole('button', { name: /Clutch repair.*₹15,916.*Balance ₹17,416/ }).waitFor();
  await look('driver-lines');
  await form.getByRole('button', { name: /Money sent.*−₹15,000.*Balance ₹2,416/ }).click();
  await form.getByText('Owed to driver now ₹17,416.').waitFor();
  await form.getByLabel('Amount sent').fill('14000');
  await save.click();
  await page.getByText('Money to driver changed.').waitFor();
  await page.getByRole('button', { name: /Driver A.*₹3,416/ }).click();
  await form.getByRole('button', { name: /Bhatta/ }).click();
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('button', { name: 'Edit trip' }).click();
  await form.getByLabel('Driver bhatta').fill('1600');
  await save.click();
  await page.getByText('Trip changed').waitFor();
  await page.goto(url + '/expenses#drivers');
  await page.getByRole('button', { name: /Driver A.*₹3,516/ }).waitFor();
});
