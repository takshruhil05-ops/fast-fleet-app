import assert from 'node:assert/strict';
import { screenTest } from './screens.ts';
import { OWNER } from './helpers.ts';

screenTest('the owner checks what needs review, puts a record right, and changes a limit', async ({ page, url, look }) => {
  const send = async (method: string, path: string, data: object) => { const res = await page.request.fetch(url + path, { method, data, headers: { 'x-fast-fleet': '1' } }); assert.equal(res.status(), 200, await res.text()); };
  await send('POST', '/api/setup', OWNER);
  await send('POST', '/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '90' });
  await send('PUT', '/api/trucks/1/fuel-start', { at: '2026-01-05T08:00', odometer: '1000', full: 'on', price: '90', mileage: '8' });
  await send('POST', '/api/trips', { truckId: '1', from: 'Town A', to: 'Town B', source: 'Transporter', freight: '20000', startedAt: '2026-01-05T08:00' });
  await send('POST', '/api/unloading', { truckId: '1', endedAt: '2026-01-07T18:30', odometer: '1240', bhatta: '0' });
  const bill = { truckId: '1', quantity: '30', pump: '2700' };
  await send('POST', '/api/refills', { ...bill, filledAt: '2026-01-06T10:20', odometer: '1100', paid: '2750', gapOk: true });
  await send('POST', '/api/refills', { ...bill, filledAt: '2026-01-07T09:00', notSame: true });
  await send('POST', '/api/expenses', { countsIn: 'other', what: 'Rent', amount: '500', paidBy: 'unknown', spentOn: '2026-01-02' });

  await page.goto(url);
  const form = page.getByRole('dialog');
  await page.locator('summary', { hasText: 'Needs review' }).click();
  await page.getByRole('heading', { name: /Possible loss \(1\)/ }).waitFor();
  await look('review-list');

  // A possible loss cannot be cleared without saying what it was.
  await page.getByRole('button', { name: /Pump ₹2,700, paid ₹2,750/ }).click();
  await look('review-item');
  await form.getByRole('button', { name: 'Checked, it\'s fine' }).click();
  await form.getByText(/what you found/).waitFor();
  await form.getByLabel('What did you find?').fill('Tip to the pump boy');
  await form.getByRole('button', { name: 'Checked, it\'s fine' }).click();
  await page.getByText('Marked as checked.').waitFor();
  assert.equal(await page.getByRole('heading', { name: /Possible loss/ }).count(), 0);
  await page.locator('summary', { hasText: 'Already checked' }).click();
  await page.getByText(/Tip to the pump boy/).waitFor();
  await look('review-checked');

  // Filling in the odometer clears the refill without it.
  await page.getByRole('button', { name: /7 Jan, 9:00 am/ }).click();
  await form.getByRole('link', { name: 'Open refill' }).click();
  await form.getByLabel('Odometer in km').fill('1200');
  await form.getByRole('button', { name: 'Save' }).click();
  await form.waitFor({ state: 'hidden' });
  await page.getByRole('link', { name: 'Home' }).click();
  await page.locator('summary', { hasText: 'Needs review' }).click();
  await page.getByRole('button', { name: /Rent/ }).waitFor();
  assert.equal(await page.getByRole('button', { name: /7 Jan, 9:00 am/ }).count(), 0);

  // A stopped truck is marked idle from its item.
  await page.getByRole('button', { name: /Truck 1/ }).last().click();
  await form.getByRole('link', { name: 'Mark idle' }).click();
  await form.getByRole('button', { name: 'Save' }).waitFor();
  await look('review-idle');
  await form.getByRole('button', { name: 'Close' }).click();

  await page.goto(`${url}/settings`);
  await page.getByRole('button', { name: 'Change limits' }).click();
  await look('review-limits');
  await form.getByLabel(/Pump and payment/).fill('50');
  await form.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Limits saved.').waitFor();
  await page.getByRole('button', { name: 'Change limits' }).click();
  await form.getByText('Change history').click();
  await form.getByText(/₹?10.* → .*50/).waitFor();
});
