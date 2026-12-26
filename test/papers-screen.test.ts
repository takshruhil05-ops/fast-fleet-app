import assert from 'node:assert/strict';
import { screenTest } from './screens.ts';
import { OWNER } from './helpers.ts';
import { dayInIndia } from '../lib/expense-rules.js';

screenTest('the owner is reminded of a paper, renews it with its cost, and turns another off', async ({ page, url, look }) => {
  const send = async (method: string, path: string, data: object) => { const res = await page.request.fetch(url + path, { method, data, headers: { 'x-fast-fleet': '1' } }); assert.equal(res.status(), 200, await res.text()); };
  const inDays = (days: number) => dayInIndia(Date.now() + days * 86_400_000), paper = { truckId: '1', active: 'on' };
  await send('POST', '/api/setup', OWNER);
  await send('POST', '/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '90' });
  await send('POST', '/api/papers', { ...paper, kind: 'insurance', expiresOn: inDays(-3) });
  await send('POST', '/api/papers', { ...paper, kind: 'permit', expiresOn: inDays(12) });

  // Expired, so Renewals stands above the missing starting fuel.
  await page.goto(url);
  const form = page.getByRole('dialog'), button = (name: string) => form.getByRole('button', { name, exact: true });
  await page.locator('summary', { hasText: 'Needs review' }).click();
  await page.getByRole('heading', { name: 'Renewals (2)' }).waitFor();
  assert.deepEqual(await page.getByRole('heading', { level: 3 }).allTextContents(), ['Renewals (2)', 'Profit may be wrong (1)']);
  assert.deepEqual(await page.locator('small.warn').allTextContents().then(all => all.map(x => x.split(' on ')[0])), ['Insurance expired']);
  await look('papers-home');

  // The warning when a trip starts can be passed.
  await page.getByRole('link', { name: 'Trips', exact: true }).click();
  await page.getByRole('button', { name: 'New trip' }).click();
  await form.getByLabel('Truck').selectOption({ index: 1 });
  await form.getByLabel('From').fill('Town A');
  await form.getByLabel('To', { exact: true }).fill('Town B');
  await form.getByLabel('Transporter').check();
  await form.getByLabel(/Full freight/).fill('20000');
  await button('Save').click();
  await form.getByText('Insurance expired. Start the trip?').waitFor();
  await look('papers-trip');
  await button('Yes, go on').click();
  await page.getByText('Trip started: Town A to Town B.').waitFor();

  // From the reminder straight to the new date.
  await page.getByRole('link', { name: 'Home' }).click();
  await page.locator('summary', { hasText: 'Needs review' }).click();
  await page.getByRole('button', { name: /Insurance expired/ }).click();
  assert.equal(await form.getByRole('button', { name: /fine/ }).count(), 0);
  await form.getByRole('link', { name: 'Renewed' }).click();
  await form.getByText('Renew Insurance, Truck 1').waitFor();
  await button('Save').click();
  await form.getByText('Enter the new expiry date.').waitFor();
  await form.getByLabel('New expiry date').fill(inDays(364));
  await form.getByLabel('Cost (optional)').fill('60000');
  assert.equal(await form.getByLabel('Renewed on').inputValue(), inDays(0));
  await look('papers-renew');
  await button('Save').click();
  await page.getByText('Insurance renewed.').waitFor();

  // The permit is turned off from its form, and a new kind of paper is added.
  await page.locator('summary', { hasText: 'Truck 1' }).click();
  await look('papers-list');
  await page.getByRole('button', { name: /^Permit/ }).click();
  await form.getByLabel('Remind me').uncheck();
  await look('papers-edit');
  await button('Save').click();
  await page.getByRole('button', { name: /^Permit.*Off/ }).waitFor();
  await page.getByRole('button', { name: 'Add paper' }).click();
  await form.getByLabel('Truck').selectOption({ index: 1 });
  await form.getByLabel('Which paper?').fill('Driver\'s licence');
  await form.getByLabel('Expires on').fill(inDays(5));
  await button('Save').click();
  await page.getByRole('button', { name: /^Driver's licence.*Expires/ }).click();
  await button('Renewed').click();
  await form.getByText('Renew Driver\'s licence, Truck 1').waitFor();
  await button('Close').click();

  await page.goto(`${url}/expenses#monthly`);
  await page.locator('summary', { hasText: 'Truck 1' }).click();
  await page.getByRole('button', { name: /Insurance/ }).waitFor();
  await page.goto(url);
  await page.locator('summary', { hasText: 'Needs review' }).click();
  assert.deepEqual(await page.getByRole('heading', { name: 'Renewals' }).allTextContents(), ['Renewals (1)']);
});
