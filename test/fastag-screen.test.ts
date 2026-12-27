import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { OWNER } from './helpers.ts';
import { screenTest } from './screens.ts';
import { refund, statement, toll, topUp } from './statement.ts';

const WEEK = statement(
  toll({ at: '06-01-2026 10:00:00', id: '1', amount: 80, plaza: 'North Plaza' }), toll({ at: '07-01-2026 18:40:00', id: '2', amount: 100, plaza: 'Gate Plaza' }),
  toll({ at: '08-01-2026 12:00:00', id: '3', amount: 45.5, plaza: 'South Plaza' }), toll({ at: '09-01-2026 09:00:00', id: '4', amount: 50, plaza: 'South Plaza' }),
  toll({ vehicle: 'HR00X0009', at: '06-01-2026 10:00:00', id: '5', amount: 300 }), refund({ at: '06-01-2026 11:00:00', id: '6', amount: 30 }), topUp('7', '05-01-2026 09:00:00', 3000));

async function openFastag(page: Page, url: string) {
  const send = (path: string, data: object) => page.request.post(url + path, { data, headers: { 'x-fast-fleet': '1' } });
  await send('/api/setup', OWNER);
  await send('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG' });
  await send('/api/trips', { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000', feeKept: 'on', startedAt: '2026-01-05T08:00' });
  await send('/api/unloading', { truckId: '1', endedAt: '2026-01-07T18:30' });
  await page.goto(url + '/expenses#fastag');
  const form = page.getByRole('dialog'), save = form.getByRole('button', { name: 'Save' });
  const upload = async (name: string, text: string) => {
    await page.getByRole('button', { name: 'Upload statement' }).click();
    await form.getByLabel(/Statement file/).setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
    await save.click();
  };
  // Each list opens in a window. After an entry the window it came from is back.
  const open = async (name: RegExp) => { if (await form.isVisible()) await form.getByRole('button', { name: 'Close' }).click(); await page.getByRole('button', { name }).click(); };
  return { form, save, upload, open };
}

screenTest('a statement is uploaded, and everything to check is settled', async ({ page, url, look }) => {
  const { form, save, upload, open } = await openFastag(page, url);
  await upload('wrong.csv', 'hello');
  await form.getByText('This is not the FASTag statement.').waitFor();
  await look('fastag-upload');
  await form.getByRole('button', { name: 'Close' }).click();
  await upload('week.csv', WEEK);
  await page.getByText('Statement uploaded: 5 new tolls, 1 new top-up, 1 row to look at.').waitFor();

  await page.locator('.am', { hasText: 'Top-ups ₹3,000 Not a cost' }).waitFor();
  await look('fastag');
  await open(/^Tags/);
  await look('fastag-tags');
  await page.getByRole('button', { name: /HR00X0009.*Whose tag is this/ }).click();
  await form.getByLabel('Who does it belong to?').selectOption('Outside the business');
  await save.click();
  await page.getByText('Saved: HR00X0009.').waitFor();
  await form.getByRole('button', { name: 'Add tag' }).click();
  await form.getByLabel('Tag ID').fill('34AB00000001');
  await look('fastag-add-tag');
  await save.click();
  await page.getByRole('button', { name: /Tag ending 000001.*Available/ }).click();
  await form.getByLabel('Who does it belong to?').selectOption('Truck 1');
  await save.click();
  await page.getByRole('button', { name: /Tag ending 000001.*Truck 1/ }).click();
  await form.getByRole('button', { name: 'Delete tag' }).click();
  await look('fastag-delete-tag');
  await form.getByRole('button', { name: 'Delete tag' }).click();
  await page.getByText('Deleted: Tag ending 000001.').waitFor();
  await open(/^Tags/);
  await look('fastag-tags-settled');
  await page.getByRole('button', { name: /Tag ending 000001.*Restore/ }).click();
  await form.getByRole('button', { name: 'Restore tag' }).click();
  await page.getByText('Restored: Tag ending 000001.').waitFor();

  await page.getByRole('button', { name: 'FASTag 3 to check' }).waitFor({ state: 'attached' });
  await open(/^FASTag for trips.*3 to check/);
  await look('fastag-trips');
  await page.getByRole('button', { name: /Toll Credit Reversal/ }).click();
  await form.getByLabel('Refund').check();
  await look('fastag-unfamiliar');
  await save.click();
  await page.getByRole('button', { name: /Toll Credit Reversal/ }).waitFor({ state: 'detached' });
  await page.getByRole('button', { name: /Gate Plaza.*Close to a trip change/ }).click();
  await form.getByLabel('Where does it belong?').selectOption({ index: 2 });
  await save.click();
  await page.getByText('Toll saved: Town A to Town B.').waitFor();
  await page.getByRole('button', { name: /Truck 1, 8 Jan .* 9 Jan.*2 tolls/ }).click();
  await look('fastag-place');
  await save.click();
  await page.getByText('2 tolls saved: Truck 1\'s own cost.').waitFor();
  assert.equal(await page.getByText(/\d+ to check/).count(), 0);

  await page.getByRole('button', { name: /Town A to Town B.*3 tolls.*₹150/ }).click();
  await form.getByRole('button', { name: /North Plaza/ }).waitFor();
  await look('fastag-trip-tolls');
  await form.getByRole('button', { name: 'Close' }).click();
  await open(/^FASTag for trucks/);
  await look('fastag-trucks');
  await page.getByRole('button', { name: /Truck 1.*not on a trip/ }).click();
  await form.getByRole('button', { name: /South Plaza.*not on a trip/ }).first().waitFor();
  await look('fastag-truck-tolls');
  await form.getByRole('button', { name: 'Close' }).click();

  await upload('week.csv', WEEK);
  await page.getByText('Nothing new: all 7 entries were already saved.').waitFor();

  // The next trip begins where the last one ended, so the settled tolls are asked about again, as one question.
  await page.request.post(url + '/api/trips', { headers: { 'x-fast-fleet': '1' }, data: { truckId: '1', from: 'Town B', to: 'Town C', source: 'FR8', freight: '32000', feeKept: 'on' } });
  await page.reload();
  await open(/^FASTag for trips/);
  await page.getByRole('button', { name: /Trip dates changed.*2 tolls/ }).click();
  await form.getByText('Now: Truck 1\'s own cost. By time: Town B to Town C.').waitFor();
  await look('fastag-again');
  await save.click();
  await page.getByText('2 tolls saved: Town B to Town C.').waitFor();

  await page.goto(url + '/trips?trip=1');
  await page.locator('.am', { hasText: 'Tolls ₹150 3 tolls' }).waitFor();
  await look('trip-tolls');
});
