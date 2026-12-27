// Check 7 of section 16 of the spec: one full trip entered on the screens from start to close, on a phone and on a computer. The figures are those of section 4.
import assert from 'node:assert/strict';
import { OWNER } from './helpers.ts';
import { screenTest } from './screens.ts';
import { statement, toll, topUp } from './statement.ts';

const CSV = statement(toll({ at: '06-01-2026 10:00:00', id: '1', amount: 2600 }), topUp('7', '04-01-2026 09:00:00', 3000), topUp('8', '10-01-2026 09:00:00', 3000));

screenTest('a whole trip is typed in, from start to close, and gives 17,460 rupees', async ({ page, url, size, look }) => {
  const send = async (method: string, path: string, data: object) => { const res = await page.request.fetch(url + path, { method, data, headers: { 'x-fast-fleet': '1' } }); assert.equal(res.status(), 200, await res.text()); };
  await send('POST', '/api/setup', OWNER);
  await send('POST', '/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '100', bhatta: '1500' });
  await send('POST', '/api/drivers', { name: 'Driver A', truckId: '1' });
  await send('PUT', '/api/trucks/1/fuel-start', { at: '2026-01-05T08:00', odometer: '1000', full: 'on', price: '92.75', mileage: '8' });

  const form = page.getByRole('dialog'), save = form.getByRole('button', { name: 'Save' });
  const tab = (name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name }).click();
  const more = async () => { if (size === 'phone') await form.getByText('More details').click(); };
  const received = async (amount: string, on: string) => {
    await page.getByRole('button', { name: 'Freight received' }).click();
    await form.getByLabel('Amount received').fill(amount);
    await form.locator('[name=receivedOn]').fill(on);
    await save.click();
    await page.getByText('Freight received is saved.').waitFor();
  };
  await page.goto(`${url}/trips`);
  await page.getByRole('button', { name: 'New trip' }).first().click();
  assert.equal(await form.getByLabel('Truck 1').isChecked(), true); // the truck on the screen
  await form.getByLabel('From').fill('Town A');
  await form.getByLabel('To', { exact: true }).fill('Town B');
  await form.getByLabel('FR8').check();
  await form.getByLabel(/Full freight/).fill('32000');
  await more();
  await form.locator('[name=startedAt]').fill('2026-01-05T08:00');
  await save.click();
  await page.getByText('Trip started: Town A to Town B.').waitFor();
  await received('19200', '2026-01-05');

  // Filled on the way, at the price already in the tank.
  await page.getByRole('button', { name: 'Add refill' }).click();
  await form.getByLabel('Quantity in kg').fill('40');
  await form.getByLabel('Amount on the pump').fill('3710');
  await form.getByLabel('Odometer in km').fill('1400');
  await more();
  await form.getByLabel('Filled on').fill('2026-01-06T12:00');
  await save.click();
  await form.waitFor({ state: 'hidden' });

  await page.getByRole('button', { name: 'Unloading complete' }).click();
  await form.getByLabel('Unloaded on').fill('2026-01-07T18:30');
  await form.getByLabel(/Odometer/).fill('1640');
  await save.click();
  await page.getByText('Unloaded: Town A to Town B.').waitFor();
  await received('11680', '2026-01-09');

  await tab('Expenses');
  await page.getByRole('button', { name: 'Diary total' }).click();
  await form.locator('[name=tripId]').selectOption({ index: 1 });
  await form.getByLabel('Total from the diary').fill('1900');
  await save.click();
  await page.getByText('Diary total saved: Town A to Town B.').waitFor();
  await page.getByRole('button', { name: /^FASTag/ }).click();
  await page.getByRole('button', { name: 'Upload statement' }).click();
  await form.getByLabel(/Statement file/).setInputFiles({ name: 'week.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
  await save.click();
  await page.getByText(/Statement uploaded: 1 new toll/).waitFor();

  await tab('Trucks');
  await page.getByRole('button', { name: 'All trips' }).click();
  await page.getByRole('button', { name: /^Past trips/ }).click();
  await page.getByRole('button', { name: /^Ready to close/ }).click();
  await page.getByRole('button', { name: /Town A to Town B.*Truck 1.*₹17,460/ }).click();
  await look('launch-ready');
  await page.getByRole('button', { name: 'Close trip' }).click();
  await form.getByRole('button', { name: 'Close this trip' }).click();
  await page.getByText('Closed: Town A to Town B.').waitFor();
});
