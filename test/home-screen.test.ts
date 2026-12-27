import assert from 'node:assert/strict';
import { OWNER } from './helpers.ts';
import { chooseDates, screenTest } from './screens.ts';

const day = (offset: number) => new Date(Date.now() + 5.5 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

screenTest('the owner enters monthly costs, then sees the profit, the expenses and each truck for the chosen dates', async ({ page, url, look }) => {
  const send = async (path: string, data: object) => { const res = await page.request.post(url + path, { data, headers: { 'x-fast-fleet': '1' } }); assert.equal(res.status(), 200, await res.text()); };
  const form = page.getByRole('dialog'), save = form.getByRole('button', { name: 'Save' }), card = (text: RegExp) => form.locator('.am').filter({ hasText: text });
  await send('/api/setup', OWNER);
  for (const n of [1, 2, 3, 4, 5, 6]) await send('/api/trucks', { name: `Truck ${n}`, registration: `HR00T000${n}`, fuel: 'CNG' });
  const load = { truckId: '1', source: 'FR8', freight: '32000', feeKept: 'on' };
  await send('/api/trips', { ...load, from: 'Town A', to: 'Town B', startedAt: '2025-12-29T08:00' });
  await send('/api/unloading', { truckId: '1', endedAt: '2026-01-03T18:00', bhatta: '1500' });
  await send('/api/expenses', { countsIn: 'truck', truckId: '1', what: 'Clutch repair', amount: '4000', paidBy: 'unknown', spentOn: '2026-01-20' });

  await page.goto(url + '/expenses');
  await page.getByRole('button', { name: 'Monthly cost' }).click();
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

  await page.getByRole('button', { name: 'Monthly cost' }).click();
  await form.locator('[name=belongs]').selectOption('All trucks, split equally');
  await form.locator('[name=kind]').selectOption('Other');
  assert.equal(await form.getByLabel('Every month').isChecked(), true);
  await form.getByLabel('What is it for?').fill('Hosting');
  await form.getByLabel('Amount').fill('600');
  await form.getByLabel('From').fill('2026-01-01');
  await form.getByText('₹600 a month, ₹100 for each truck').waitFor();
  await save.click();
  await page.getByText('Cost saved: Hosting.').waitFor();

  await page.getByRole('link', { name: 'Home' }).click();
  await chooseDates(page, '2026-01-31', '2026-01-01');
  await form.getByText('The To date cannot be before the From date.').waitFor();
  await look('home-dates');
  await form.getByLabel('From').fill('2026-01-01');
  await form.getByLabel('To').fill('2026-01-31');
  await form.getByRole('button', { name: 'Show' }).click();
  // 32,000 less the fee of 1,120 and bhatta of 1,500, then a repair of 4,000, insurance and all of the shared cost.
  const profit = page.locator('section', { has: page.getByRole('heading', { name: 'Profit' }) }), expenses = page.locator('section', { has: page.getByRole('heading', { name: 'Expenses' }) });
  await profit.getByText('19,780').waitFor();
  await profit.getByText('Provisional, 1 trip done').waitFor();
  await expenses.getByText('₹12,220').waitFor();
  for (const bar of [/₹4,000.*Repairs/, /₹2,620.*Trip costs/, /₹5,600.*Other/]) await expenses.getByRole('button', { name: bar }).waitFor();
  await page.getByRole('link', { name: /Still due today.*₹30,880/ }).waitFor();
  await page.getByRole('heading', { name: 'To review today' }).waitFor();
  await look('home');
  await page.reload(); // the dates stay
  await profit.getByText('19,780').waitFor();
  await page.getByRole('link', { name: /^Truck 1.*₹32,000.*1 trip done.*At Town B/ }).waitFor();
  await page.getByRole('link', { name: /^Truck 6.*₹0.*0 trips done.*No trips yet/ }).scrollIntoViewIfNeeded();
  await look('home-trucks');
  await page.getByRole('button', { name: 'See details' }).click();
  for (const text of [/Profit ₹19,780/, /Freight ₹32,000/, /Repairs ₹4,000/]) await card(text).waitFor();
  await look('home-profit');
  await form.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Reports' }).click();
  await look('home-reports');
  await page.getByRole('button', { name: 'Why cash differs' }).click();
  // No bank money but the hosting of 600: the freight is still due, the driver is owed, the repair has no known payer and the insurance was paid in December.
  for (const heading of ['Less cash than profit', 'More cash than profit']) await form.getByRole('heading', { name: heading }).waitFor();
  for (const text of [/^Profit ₹19,780/, /Freight still due on 31 Jan.2026 −₹30,880/, /Drivers are owed more \+₹1,500/, /Not known who paid \+₹4,000/, /paid on other dates \+₹5,000/, /^Cash added to the bank −₹600/]) await card(text).waitFor();
  await look('home-cash');
  await form.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Reports' }).click();
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download Excel' }).click()]);
  assert.equal(file.suggestedFilename(), 'Fast Fleet 2026-01-01 to 2026-01-31.xlsx');
  assert.equal(await file.failure(), null);

  // A truck's own profit follows the same dates.
  await page.getByRole('link', { name: /^Truck 1/ }).click();
  await page.getByRole('button', { name: 'Profit', exact: true }).click();
  await page.getByText('₹20,280').waitFor();
  await page.getByText('profit from 1 to 31 Jan').scrollIntoViewIfNeeded();
  await look('truck-profit');
  await page.getByRole('button', { name: 'See details' }).click();
  await card(/Clutch repair ₹4,000/).waitFor();
  await card(/₹600 split by 6 trucks/).waitFor();
  await look('truck-profit-details');
  await form.getByRole('button', { name: /Town A to Town B/ }).click();
  await card(/Diary total Missing/).waitFor();
  await look('trip-money');

  // Other dates chosen on Past trips change this profit too.
  await form.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'All trips' }).click();
  await page.getByRole('button', { name: /^Past trips/ }).click();
  await chooseDates(page, '2026-01-01', '2026-01-03');
  await page.getByRole('button', { name: 'One truck' }).click();
  await page.getByText('profit from 1 to 3 Jan').waitFor();
  assert.equal(await page.getByText('₹20,280').count(), 0);

  await page.goto(url);
  await page.getByRole('link', { name: /Still due/ }).click();
  assert.equal(await page.getByRole('button', { name: /^Money due/ }).getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: /^Town A to Town B/ }).waitFor(); // an old trip is not hidden by the dates
});

screenTest('the profit is compared with the same days before, and each expense says how much it changed', async ({ page, url, look }) => {
  const send = async (path: string, data: object) => { const res = await page.request.post(url + path, { data, headers: { 'x-fast-fleet': '1' } }); assert.equal(res.status(), 200, await res.text()); };
  await send('/api/setup', OWNER);
  await send('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG' });
  const trip = async (from: number, to: number, freight: string) => {
    await send('/api/trips', { truckId: '1', from: 'Town A', to: 'Town B', source: 'Transporter', freight, startedAt: `${day(from)}T08:00` });
    await send('/api/unloading', { truckId: '1', endedAt: `${day(to)}T09:00`, bhatta: '0' });
  };
  await trip(-20, -19, '5000');
  await trip(-12, -10, '10000');
  await trip(-6, -3, '15000');
  await send('/api/expenses', { countsIn: 'truck', truckId: '1', what: 'New tyre', amount: '3000', paidBy: 'business', spentOn: day(-2) });
  await page.goto(url);
  await page.getByRole('button', { name: /change dates/ }).click();
  await page.getByRole('button', { name: 'Last 7 days' }).click();
  await page.getByText('+20.0%').waitFor(); // 12,000 after 10,000
  const repairs = page.getByRole('button', { name: /Repairs/ });
  await repairs.click();
  await repairs.getByText('₹3,000 more').waitFor({ state: 'attached' });
  assert.equal(await repairs.getAttribute('aria-pressed'), 'true');
  await look('home-compared');
});

screenTest('a truck that stood still is marked idle, and the next trip begins after that', async ({ page, url, size, look }) => {
  const send = async (path: string, data: object) => { const res = await page.request.post(url + path, { data, headers: { 'x-fast-fleet': '1' } }); assert.equal(res.status(), 200, await res.text()); };
  const form = page.getByRole('dialog');
  await send('/api/setup', OWNER);
  await send('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG' });
  await send('/api/trips', { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000', startedAt: `${day(-8)}T08:00` });
  await send('/api/unloading', { truckId: '1', endedAt: `${day(-5)}T18:00` });
  await page.goto(url + '/trips?view=all');
  await page.getByText('Not moving. Idle?').waitFor();
  await look('trips-idle');
  await page.getByRole('button', { name: 'Mark idle' }).click();
  assert.equal(await form.getByLabel('Idle since').inputValue(), `${day(-5)}T18:00`);
  await form.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Marked idle: Truck 1.').waitFor();

  await page.getByRole('button', { name: 'New trip' }).first().click();
  await form.getByLabel('Truck 1').check();
  if (size === 'phone') await form.getByText('More details').click();
  assert.notEqual((await form.getByLabel('Trip began').inputValue()).slice(0, 10), day(-5));
  await form.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'End idle' }).click();
  assert.equal((await form.getByLabel(/Idle until/).inputValue()).slice(0, 10), day(0));
  await form.getByText('Change history').click();
  await form.getByText('Added').waitFor();
  await form.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Idle time changed: Truck 1.').waitFor();
});
