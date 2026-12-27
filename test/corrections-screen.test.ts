import assert from 'node:assert/strict';
import { DIARY, DRIVEN, LOAD, REST, STATEMENT } from './example.ts';
import { OWNER } from './helpers.ts';
import { screenTest } from './screens.ts';

screenTest('a closed trip is corrected with a reason, an expense and a trip are deleted and restored, and a forgotten trip is added', async ({ page, url, look }) => {
  const send = async (path: string, data: object = {}, method = 'post') => { const res = await page.request.fetch(url + path, { method, data, headers: { 'x-fast-fleet': '1' } }); assert.equal(res.status(), 200, await res.text()); };
  await send('/api/setup', OWNER);
  await send('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '100', bhatta: '1500' });
  await send('/api/drivers', { name: 'Driver A', truckId: '1' });
  await send('/api/trucks/1/fuel-start', { at: '2026-01-05T08:00', odometer: '1000', full: 'on', price: '92.75', mileage: '8' }, 'put');
  await send('/api/trips', LOAD);
  await send('/api/receipts', { ...REST, amount: '19200', receivedOn: '2026-01-05' });
  await send('/api/unloading', { truckId: '1', ...DRIVEN });
  await send('/api/expenses', DIARY);
  await send('/api/statements', { csv: STATEMENT });
  await send('/api/receipts', REST);
  await send('/api/trips/1/close');

  const form = page.getByRole('dialog'), button = (name: string) => form.getByRole('button', { name, exact: true });
  await page.goto(url + '/trips?trip=1');
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('button', { name: 'Extra or deduction' }).click();
  await form.getByLabel('Deduction').check();
  await form.getByLabel('Amount').fill('1000');
  await form.getByLabel('Reason').fill('Shortage');
  await button('Save').click(); // its own reason is enough
  await page.getByText('Saved.').waitFor();

  await page.goto(url + '/expenses?expense=1');
  await button('Edit diary total').click();
  await form.getByLabel('Total from the diary').fill('2000');
  await button('Save').click();
  await form.getByText('This changes a closed trip.').waitFor();
  await form.getByText('₹16,460 → ₹16,360').waitFor();
  await button('Yes, save it').click();
  await form.getByText('Enter the reason.').waitFor();
  await form.getByLabel('Reason', { exact: true }).fill('Added up wrong');
  await look('closed-reason');
  await button('Yes, save it').click();
  await page.getByText('Diary total changed: Town A to Town B.').waitFor();

  await page.goto(url + '/trips?trip=1');
  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('button', { name: 'Edit trip' }).click();
  await form.getByLabel('Reason for the change').waitFor();
  await button('Delete').click();
  await form.getByText('Also deletes its 1 expense, freight received, extras and deductions. You can restore it in Settings.').waitFor();
  await look('trip-delete');
  await button('Delete').click();
  await form.getByText('₹16,360, deleted').waitFor();
  await form.getByLabel('Reason', { exact: true }).fill('Never ran');
  await button('Yes, save it').click();
  await page.getByText('Deleted: Town A to Town B.').waitFor();
  await page.getByText('No trips', { exact: true }).waitFor();

  await page.goto(url + '/settings#bin');
  await look('deleted-records');
  await page.getByRole('button', { name: /Town A to Town B.*Truck 1.*Deleted .* by owner/ }).click();
  await form.getByText('Also restores what was deleted with it.').waitFor();
  assert.equal(await form.getByRole('button', { name: 'Erase for good' }).count(), 0);
  await look('deleted-restore');
  await button('Restore').click();
  await page.getByText('Restored: Town A to Town B.').waitFor();
  await page.getByText('Nothing deleted.').waitFor();

  // A trip between the first and a later one.
  await send('/api/trips', { ...LOAD, from: 'Town D', to: 'Town E', startedAt: '2026-01-12T08:00' });
  await page.goto(url + '/trips');
  await page.getByRole('button', { name: 'New trip' }).click();
  await form.getByLabel('Truck 1').check();
  await form.getByLabel('From').fill('Town B');
  await form.getByLabel('To', { exact: true }).fill('Town D');
  await form.getByLabel('Transporter').check();
  await form.getByLabel(/Full freight/).fill('20000');
  await form.getByLabel('Already unloaded').check();
  assert.equal(await form.getByLabel('Driver bhatta').inputValue(), '1500');
  await form.getByLabel('Unloaded on').fill('2026-01-13T18:00');
  assert.equal(await form.getByLabel('Trip began').inputValue(), '2026-01-07T18:30');
  await form.getByLabel('Odometer').fill('1800');
  await button('Save').click();
  await form.getByText('These dates overlap with Town D to Town E').waitFor();
  await form.getByLabel('Unloaded on').fill('2026-01-10T18:00');
  await form.getByLabel('Unloaded on').scrollIntoViewIfNeeded();
  await look('trips-forgotten');
  await button('Save').click();
  await page.getByText('Trip added: Town B to Town D.').waitFor();
  await page.goto(url + '/trips?sift=missing');
  await page.getByRole('button', { name: /Town B to Town D.*Truck 1, 7 to 10 Jan/ }).waitFor();
});
