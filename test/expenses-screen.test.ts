import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { OWNER } from './helpers.ts';
import { chooseDates, screenTest } from './screens.ts';

async function openExpenses(page: Page, url: string) {
  const send = (path: string, data: object) => page.request.post(url + path, { data, headers: { 'x-fast-fleet': '1' } });
  await send('/api/setup', OWNER);
  await send('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG' });
  await send('/api/trucks', { name: 'Truck 2', registration: 'HR00T0002', fuel: 'CNG' });
  await send('/api/drivers', { name: 'Driver A', truckId: '1' });
  const load = { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000', feeKept: 'on', startedAt: '2026-01-05T08:00' };
  await send('/api/trips', load);
  await send('/api/unloading', { truckId: '1', endedAt: '2026-01-07T18:30' });
  await send('/api/trips', { ...load, from: 'Town B', to: 'Town C', startedAt: '2026-01-07T18:30' });
  await page.goto(url + '/expenses');
  return { form: page.getByRole('dialog'), save: page.getByRole('dialog').getByRole('button', { name: 'Save' }) };
}

const kind = (page: Page, name: string) => page.locator('.pick', { hasText: name });

screenTest('a diary total is entered, and opens under its trip', async ({ page, url, look }) => {
  const { form, save } = await openExpenses(page, url);
  await look('expenses-empty');
  await chooseDates(page, '2026-01-01', '2026-01-31');
  await page.getByRole('button', { name: 'Diary total' }).click();
  await form.locator('[name=tripId]').selectOption({ index: 2 });
  assert.equal(await form.locator('[name=spentOn]').inputValue(), '2026-01-07');
  assert.equal(await form.locator('[name=driverId] option:checked').innerText(), 'Driver A');
  await form.getByLabel('Total from the diary').fill('1710');
  await look('diary-total');
  await save.click();
  await page.getByText('Diary total saved: Town A to Town B.').waitFor();

  await page.getByRole('button', { name: 'Add expense' }).click();
  await form.getByLabel('Trip', { exact: true }).check();
  await form.locator('[name=tripId]').selectOption({ index: 1 });
  await form.getByLabel('What was it for?').fill('Parking');
  await form.getByLabel('Full amount').fill('400');
  await form.getByLabel('Driver', { exact: true }).check();
  await form.getByText('Lowers the trip\'s profit.').waitFor();
  await save.click();
  await page.getByText('Expense saved: Parking.').waitFor();

  await kind(page, 'Trip').getByText('₹1,710').waitFor(); // the parking was today, outside these dates
  await look('expenses-trips');
  await page.getByRole('button', { name: /Diary total.*Truck 1, Town A to Town B, 7 Jan/ }).click();
  await form.getByText('Driver A').waitFor();
  await form.getByRole('button', { name: 'Edit diary total' }).click();
  await form.getByLabel('Total from the diary').fill('1716');
  await save.click();
  await page.getByRole('button', { name: /Diary total.*₹1,716/ }).waitFor();
});

screenTest('a part-paid repair goes under its truck, and the rest is paid', async ({ page, url, size, look }) => {
  const { form, save } = await openExpenses(page, url);
  await page.getByRole('button', { name: 'Add expense' }).click();
  await look('expense-start');
  assert.equal(await form.getByLabel('Truck 1', { exact: true }).isVisible(), false);
  await form.getByLabel('Truck', { exact: true }).check();
  await form.getByLabel('Truck 1', { exact: true }).check();
  await form.getByLabel('What was it for?').fill('Clutch repair');
  await form.getByLabel('Full amount').fill('18500');
  await form.getByLabel('Driver', { exact: true }).check();
  assert.equal(await form.locator('[name=driverId] option:checked').innerText(), 'Driver A');
  await form.getByLabel('Business').check();
  assert.equal(await form.locator('[name=driverId]').isVisible(), false);
  await form.getByLabel('Only part is paid').check();
  await form.getByLabel('Paid now').fill('8500');
  await form.getByText('Lowers the truck\'s monthly profit. Left to pay: ₹10,000.').waitFor();
  await look('expense-new');
  if (size === 'phone') { await form.getByText('More details').click(); await form.getByLabel('Date').waitFor(); }
  await save.click();
  await kind(page, 'Truck').getByText('₹18,500').click();
  await page.getByRole('button', { name: /Clutch repair.*Truck 1.*₹10,000 left to pay.*₹18,500/ }).waitFor();
  await look('expenses-trucks');

  await page.getByRole('button', { name: /^Drivers and bills/ }).click();
  await page.getByRole('heading', { name: 'Bills left to pay' }).waitFor();
  await look('expenses-bills');
  await page.getByRole('button', { name: /Clutch repair.*₹10,000 of ₹18,500 left/ }).click();
  await look('expense-details');
  await form.getByRole('button', { name: 'Pay the rest' }).click();
  assert.equal(await form.getByLabel('Amount paid').inputValue(), '10000');
  await form.getByLabel('Amount paid').fill('10001');
  await save.click();
  await form.getByText('Only ₹10,000 is left on this bill.').waitFor();
  await form.getByLabel('Amount paid').fill('10000');
  await form.getByText('after this ₹0.').waitFor();
  await look('expense-pay');
  await save.click();
  await page.getByText('No bills left to pay.').waitFor();
});

screenTest('an other expense needs no truck or trip', async ({ page, url }) => {
  const { form, save } = await openExpenses(page, url);
  await page.getByRole('button', { name: 'Add expense' }).click();
  await form.getByLabel('Other', { exact: true }).check();
  await form.getByText('Shared by all trucks').waitFor();
  await form.getByLabel('What was it for?').fill('Stationery');
  await form.getByLabel('Full amount').fill('900');
  await form.getByLabel('Business').check();
  await save.click();
  await kind(page, 'Other').click();
  await page.getByRole('button', { name: /Stationery.*₹900/ }).waitFor();
});

screenTest('a diary total moved to another truck\'s trip takes that trip\'s driver and date', async ({ page, url }) => {
  const { form, save } = await openExpenses(page, url), send = (path: string, data: object) => page.request.post(url + path, { data, headers: { 'x-fast-fleet': '1' } });
  await send('/api/drivers', { name: 'Driver B', truckId: '2' });
  await send('/api/trips', { truckId: '2', from: 'Town X', to: 'Town Y', source: 'FR8', freight: '32000', startedAt: '2026-01-02T08:00' });
  await send('/api/unloading', { truckId: '2', endedAt: '2026-01-04T18:30' });
  await send('/api/expenses', { diary: true, tripId: '1', amount: '500' });
  await page.goto(url + '/expenses?expense=1');
  await form.getByText('Driver A').waitFor();
  await form.getByRole('button', { name: 'Edit diary total' }).click();
  await form.locator('[name=tripId]').selectOption({ label: 'Truck 2: Town X to Town Y, 2 Jan 2026' });
  await save.click();
  await page.getByText('Diary total changed: Town X to Town Y.').waitFor();
  await page.goto(url + '/expenses?expense=1');
  await form.getByText(/Truck 2, Town X to Town Y, 4 Jan 2026/).waitFor();
  await form.getByText('Driver B').waitFor();
});

screenTest('each part of Expenses has its own address, and a reload keeps it open', async ({ page, url }) => {
  const { form } = await openExpenses(page, url), title = (name: string) => page.getByRole('heading', { name, exact: true });
  await title('Trip expenses').waitFor();
  for (const name of ['Truck', 'Monthly', 'Other']) { await kind(page, name).click(); await title(`${name} expenses`).waitFor(); }
  await page.getByRole('button', { name: /^FASTag/ }).click();
  await title('Statement').waitFor();
  await page.getByRole('button', { name: /^Drivers and bills 1 to check/ }).click(); // no salary is set yet
  await title('Drivers').waitFor();
  await page.reload();
  await title('Drivers').waitFor();
  await page.goto(url + '/expenses#truck');
  await title('Truck expenses').waitFor();
  await page.getByRole('button', { name: 'Add expense' }).click();
  assert.equal(await form.getByLabel('Truck', { exact: true }).isChecked(), true);
});
