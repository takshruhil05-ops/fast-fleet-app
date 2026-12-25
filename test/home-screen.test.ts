import assert from 'node:assert/strict';
import { OWNER } from './helpers.ts';
import { screenTest } from './screens.ts';

const day = (offset: number) => new Date(Date.now() + 5.5 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

screenTest('the owner enters monthly costs, then sees each truck\'s profit on Home for the chosen dates', async ({ page, url, look }) => {
  const send = async (path: string, data: object) => { const res = await page.request.post(url + path, { data, headers: { 'x-fast-fleet': '1' } }); assert.equal(res.status(), 200, await res.text()); };
  const form = page.getByRole('dialog'), save = form.getByRole('button', { name: 'Save' });
  await send('/api/setup', OWNER);
  for (const n of [1, 2, 3, 4, 5, 6]) await send('/api/trucks', { name: `Truck ${n}`, registration: `HR00T000${n}`, fuel: 'CNG' });
  const load = { truckId: '1', source: 'FR8', freight: '32000', feeKept: 'on' };
  await send('/api/trips', { ...load, from: 'Town A', to: 'Town B', startedAt: '2025-12-29T08:00' });
  await send('/api/unloading', { truckId: '1', endedAt: '2026-01-03T18:00', bhatta: '1500' });
  await send('/api/expenses', { countsIn: 'truck', truckId: '1', what: 'Clutch repair', amount: '4000', paidBy: 'unknown', spentOn: '2026-01-20' });

  await page.goto(url + '/expenses');
  await page.getByRole('link', { name: 'Monthly' }).click();
  await page.getByRole('button', { name: 'Monthly or yearly cost' }).click();
  await form.locator('[name=belongs]').selectOption('Truck 1');
  await form.locator('[name=kind]').selectOption('Insurance');
  assert.equal(await form.getByLabel('For a period').isChecked(), true);
  await form.getByLabel('Amount').fill('60000');
  await form.getByLabel('From').fill('2026-01-01');
  assert.equal(await form.getByLabel('Until').inputValue(), '2026-12-31');
  assert.equal(await form.getByLabel('Paid on').inputValue(), '2026-01-01');
  await form.getByLabel('Paid on').fill('2025-12-20');
  await form.getByText('₹5,000 a month').waitFor();
  await look('monthly-cost-form');
  await save.click();
  await page.getByText('Cost saved: Insurance.').waitFor();

  await page.getByRole('button', { name: 'Monthly or yearly cost' }).click();
  await form.locator('[name=belongs]').selectOption('All trucks, split equally');
  await form.locator('[name=kind]').selectOption('Other');
  assert.equal(await form.getByLabel('Every month').isChecked(), true);
  await form.getByLabel('What is it for?').fill('Hosting');
  await form.getByLabel('Amount').fill('600');
  await form.getByLabel('From').fill('2026-01-01');
  await form.getByText('₹600 a month, ₹100 for each truck').waitFor();
  await save.click();
  await page.getByText('Cost saved: Hosting.').waitFor();
  await page.locator('summary', { hasText: 'Truck 1' }).filter({ visible: true }).click();
  await page.getByRole('button', { name: /Insurance.*1 Jan 2026 to 31 .*₹5,000/ }).waitFor();
  await look('monthly-costs');

  await page.getByRole('link', { name: 'Home' }).click();
  await page.getByRole('button', { name: /This month/ }).click();
  await look('home-dates');
  await form.getByLabel('From').fill('2026-01-31');
  await form.getByLabel('To').fill('2026-01-01');
  await form.getByRole('button', { name: 'Show these dates' }).click();
  await form.getByText('The To date cannot be before the From date.').waitFor();
  await form.getByLabel('From').fill('2026-01-01');
  await form.getByLabel('To').fill('2026-01-31');
  await form.getByRole('button', { name: 'Show these dates' }).click();
  // 32,000 less the fee of 1,120 and bhatta of 1,500, then a repair of 4,000, insurance and all of the shared cost.
  await page.getByRole('button', { name: /^Profit ₹19,780/ }).waitFor();
  await page.getByRole('link', { name: /Trips done 1/ }).waitFor();
  await page.getByRole('link', { name: /Still due today ₹30,880/ }).waitFor();
  assert.equal(await page.getByRole('button', { name: /^Truck 1/ }).isVisible(), false); // lists start folded
  await look('home');
  await page.reload();
  await page.getByRole('button', { name: /^Profit ₹19,780/ }).click();
  await page.getByText('Provisional').waitFor();
  assert.equal(await page.getByRole('button', { name: /^Truck \d/ }).filter({ visible: true }).count(), 5);
  await page.getByRole('button', { name: 'Show all 6' }).click();
  await page.getByRole('button', { name: /^Truck 6.*No trips yet.*−₹100/ }).waitFor();
  await look('home-trucks');

  await page.getByRole('button', { name: 'Why cash differs' }).click();
  // No bank money but the hosting of 600: the freight is still due, the driver is owed, the repair has no known payer and the insurance was paid in December.
  for (const line of [/^Profit ?₹19,780/, /Freight still due on 31 Jan.2026 ?−₹30,880/, /Drivers are owed more ?₹1,500/, /Not known who paid ?₹4,000/, /paid on other dates ?₹5,000/, /^Cash added to the bank.*−₹600/])
    await form.locator('.line').filter({ hasText: line }).waitFor();
  await look('home-cash');
  await form.getByRole('button', { name: 'Close' }).click();
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download Excel' }).click()]);
  assert.equal(file.suggestedFilename(), 'Fast Fleet 2026-01-01 to 2026-01-31.xlsx');
  assert.equal(await file.failure(), null);

  await page.getByRole('button', { name: /^Truck 1.*At Town B since 3 Jan 2026.*₹20,280/ }).click();
  await form.getByText('Truck profit').waitFor();
  assert.equal(await form.getByText('Clutch repair').isVisible(), false);
  await form.locator('summary', { hasText: 'Expenses' }).last().click();
  await form.getByText('Clutch repair').waitFor();
  await form.getByText('₹600 split by 6 trucks').waitFor();
  await form.locator('summary', { hasText: 'Trip profit' }).click();
  await form.locator('summary', { hasText: 'Town A to Town B' }).click();
  await form.getByText('Income').waitFor();
  await form.getByText('Diary total not entered').waitFor();
  await look('home-truck');
  await form.getByRole('link', { name: 'Open trip' }).click();
  await form.getByRole('button', { name: 'Edit trip' }).waitFor();

  await page.goto(url);
  await page.getByRole('link', { name: /Still due/ }).click();
  await page.getByRole('heading', { name: /Money still due/ }).waitFor();
});

screenTest('a truck that stood still is marked idle, and the next trip begins after that', async ({ page, url, look }) => {
  const send = async (path: string, data: object) => { const res = await page.request.post(url + path, { data, headers: { 'x-fast-fleet': '1' } }); assert.equal(res.status(), 200, await res.text()); };
  const form = page.getByRole('dialog');
  await send('/api/setup', OWNER);
  await send('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG' });
  await send('/api/trips', { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000', startedAt: `${day(-8)}T08:00` });
  await send('/api/unloading', { truckId: '1', endedAt: `${day(-5)}T18:00` });
  await page.goto(url + '/trips');
  await page.getByText('Not moving. Idle?').waitFor();
  await look('trips-idle');
  await page.getByRole('button', { name: /Truck 1.*Mark idle/ }).click();
  assert.equal(await form.getByLabel('Idle since').inputValue(), `${day(-5)}T18:00`);
  await form.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Marked idle: Truck 1.').waitFor();
  await page.getByRole('button', { name: /Truck 1.*Idle since/ }).click();
  await form.getByText('Change history').click();
  await form.getByText('Added').waitFor();
  await form.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'New trip' }).click();
  await form.locator('[name=truckId]').selectOption('Truck 1');
  if (!await form.getByLabel('Trip began').isVisible()) await form.getByText('More details').click();
  assert.notEqual((await form.getByLabel('Trip began').inputValue()).slice(0, 10), day(-5));
});
