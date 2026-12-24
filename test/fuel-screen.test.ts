import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { OWNER } from './helpers.ts';
import { screenTest } from './screens.ts';

async function openFuel(page: Page, url: string) {
  const send = (method: string, path: string, data: object) => page.request.fetch(url + path, { method, data, headers: { 'x-fast-fleet': '1' } });
  await send('POST', '/api/setup', OWNER);
  await send('POST', '/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '100' });
  await send('POST', '/api/trucks', { name: 'Truck 2', registration: 'HR00T0002', fuel: 'Diesel' });
  await send('POST', '/api/drivers', { name: 'Driver A', truckId: '1' });
  const load = { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000', feeKept: 'on', startedAt: '2026-01-05T08:00' };
  await send('POST', '/api/trips', load);
  await send('POST', '/api/unloading', { truckId: '1', endedAt: '2026-01-07T18:30', odometer: '1240' });
  await send('POST', '/api/trips', { ...load, from: 'Town B', to: 'Town C', startedAt: '2026-01-07T18:30' });
  await send('POST', '/api/unloading', { truckId: '1', endedAt: '2026-01-09T18:30', odometer: '1400' });
  await page.goto(url + '/fuel');
  return { send, form: page.getByRole('dialog'), save: page.getByRole('dialog').getByRole('button', { name: 'Save' }) };
}
const START = { at: '2026-01-05T08:00', odometer: '1000', full: 'on', price: '90', mileage: '8' };

screenTest('starting fuel and a full refill are entered, and the trip shows its fuel', async ({ page, url, size, look }) => {
  const { form, save } = await openFuel(page, url);
  await page.getByText('No refills yet.').waitFor();
  await look('fuel-empty');
  await page.getByRole('button', { name: /Truck 1.*Starting fuel is not entered/ }).click();
  await form.getByRole('button', { name: 'Enter starting fuel' }).click();
  // The truck's first trip is where its records begin.
  assert.equal(await form.locator('[name=at]').inputValue(), '2026-01-05T08:00');
  await form.getByLabel('Odometer in km').fill('1000');
  await form.getByLabel('The tank was full').check();
  assert.equal(await form.getByLabel('Fuel in the tank in kg').inputValue(), '100');
  await form.getByLabel('Price of one kg').fill('90');
  await form.getByLabel('Rough mileage in km per kg').fill('8');
  await look('fuel-start');
  await save.click();
  await page.getByRole('button', { name: /Truck 1.*8 km per kg.*50 kg/ }).waitFor();

  await page.getByRole('button', { name: 'Add refill' }).click();
  await form.locator('[name=truckId]').selectOption('Truck 1');
  await form.getByLabel('Quantity in kg').fill('55');
  await form.getByLabel('Amount on the pump').fill('5225');
  await form.getByText('₹95 per kg').waitFor();
  await form.getByLabel('The tank was filled to full').check();
  await form.getByLabel('Odometer in km').fill('1400');
  await look('refill-new');
  if (size === 'phone') await form.getByText('More details').click();
  await form.getByLabel('Filled on').fill('2026-01-09T19:00');
  await form.getByLabel('Driver', { exact: true }).check();
  assert.equal(await form.locator('[name=driverId] option:checked').innerText(), 'Driver A');
  await save.click();
  await page.getByText('Refill saved: 55 kg for Truck 1.').waitFor();
  await look('fuel');

  await page.getByRole('button', { name: /Truck 1.*7\.27 km per kg.*in the tank/ }).click();
  await form.getByText('₹92.75 per kg').waitFor();
  await form.getByText('Left in the tank').waitFor();
  await look('fuel-balance');
  await form.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('link', { name: 'Trips' }).click();
  await page.getByRole('button', { name: /Town A to Town B.*Truck 1/ }).first().click();
  await form.getByText('33 kg for 240 km').waitFor();
  await form.getByText('−₹2,970').waitFor();
  await form.getByText('Change history').click();
  await form.getByText('Fuel used: 30 kg → 33 kg').waitFor();
  await form.getByText('Fuel used: 30 kg → 33 kg').scrollIntoViewIfNeeded();
  await look('trip-fuel-history');
});

screenTest('a doubtful refill asks, is listed to check, and can be corrected or taken out', async ({ page, url, look }) => {
  const { send, form, save } = await openFuel(page, url);
  await send('PUT', '/api/trucks/1/fuel-start', START);
  await page.reload();
  await page.getByRole('button', { name: 'Add refill' }).click();
  await form.locator('[name=truckId]').selectOption('Truck 1');
  await form.getByLabel('Quantity in kg').fill('55');
  await form.getByLabel('Amount on the pump').fill('5225');
  await form.getByLabel('Odometer in km').fill('1300');
  await save.click();
  await form.getByText('The odometer, 1,300 km, is lower than 1,400 km').waitFor();
  await look('refill-asks');
  await form.getByRole('button', { name: 'Yes, save it' }).click();
  await page.getByRole('heading', { name: 'Fuel to check 1' }).waitFor();
  await look('fuel-to-check');

  await page.getByRole('button', { name: /lower than 1,400 km/ }).click();
  await form.getByLabel('Odometer in km').fill('1400');
  await save.click();
  await page.getByText('Nothing to check.').waitFor();
  await page.getByRole('button', { name: /Truck 1.*55 kg/ }).last().click();
  await form.getByText('Change history').click();
  await form.getByText('Odometer: 1,300 km → 1,400 km').waitFor();
  await form.getByLabel('Quantity in kg').fill('0');
  await save.click();
  await page.getByText('No refills yet.').waitFor();
});

screenTest('a truck without odometers says why its trips have no fuel figure', async ({ page, url, look }) => {
  const { send, form, save } = await openFuel(page, url);
  await page.getByRole('link', { name: 'Trips' }).click();
  await page.getByRole('button', { name: /Town A to Town B.*Truck 1/ }).first().click();
  await form.getByText('Enter Truck 1\'s starting fuel in the Fuel tab').waitFor();
  await form.getByRole('button', { name: 'Close' }).click();

  await send('PUT', '/api/trucks/1/fuel-start', START);
  await send('POST', '/api/trips', { truckId: '1', from: 'Town C', to: 'Town D', source: 'FR8', freight: '32000', startedAt: '2026-01-09T18:30' });
  await page.reload();
  await page.getByRole('button', { name: 'Unloading complete' }).click();
  await form.getByLabel('Odometer in km').waitFor(); // in view on a phone too
  await save.click();
  await page.getByRole('button', { name: /Town C to Town D.*Truck 1/ }).first().click();
  await form.getByText('The odometer when it ended, or when the trip before it ended, is missing').waitFor();
  await look('trip-no-odometer');
});
