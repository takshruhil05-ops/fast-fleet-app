import assert from 'node:assert/strict';
import { screenTest } from './screens.ts';
import { OWNER } from './helpers.ts';
import { addDays, firstDayOf } from '../lib/cost-rules.js';
import { dayInIndia } from '../lib/expense-rules.js';

screenTest('the owner enters the starting figures, collects old freight and sees it as cash only', async ({ page, url, look }) => {
  const send = async (method: string, path: string, data: object) => { const res = await page.request.fetch(url + path, { method, data, headers: { 'x-fast-fleet': '1' } }); assert.equal(res.status(), 200, await res.text()); };
  const start = firstDayOf(dayInIndia(Date.now()));
  await send('POST', '/api/setup', OWNER);
  await send('POST', '/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '90' });
  await send('POST', '/api/drivers', { name: 'Driver A', truckId: '1' });

  await page.goto(`${url}/settings#start`);
  const form = page.getByRole('dialog'), button = (name: string) => form.getByRole('button', { name, exact: true }), close = () => button('Close').click();
  /** Each part of the starting figures opens in a window, which is back after an entry. */
  const open = (name: RegExp) => page.getByRole('button', { name }).click();
  await page.getByRole('button', { name: 'Choose start date' }).click();
  await form.getByLabel('Records begin on').selectOption(start);
  await form.getByLabel(/FASTag balance/).fill('5000');
  await look('opening-date');
  await button('Save').click();
  await page.getByText('Start date saved.').waitFor();

  await look('opening');
  await open(/^Driver balances/);
  await form.getByRole('button', { name: /Driver A/ }).click();
  await form.getByLabel(/Balance after/).fill('3000');
  await form.getByLabel('Driver owes you').check();
  await look('opening-driver');
  await button('Save').click();
  await form.getByRole('button', { name: /Driver A.*₹3,000/ }).waitFor();
  await close();
  await open(/^Old freight/);
  await form.getByRole('button', { name: 'Add old freight' }).click();
  await form.getByLabel('FR8').check();
  await form.getByLabel(/Which load/).fill('Town X to Town Y');
  await form.getByLabel('Unpaid at the start').fill('12000');
  await look('opening-freight');
  await button('Save').click();
  await form.getByRole('button', { name: /Town X to Town Y.*₹12,000/ }).waitFor();
  await close();
  await open(/^Old bills/);
  await form.getByRole('button', { name: 'Add old bill' }).click();
  await form.getByLabel('What is it for?').fill('Tyre shop');
  await form.getByLabel('Unpaid at the start').fill('8000');
  await button('Save').click();
  await form.getByRole('button', { name: /Tyre shop/ }).waitFor();

  await close();
  await open(/^Trucks.*Odometer|^Trucks.*not entered/);
  await form.getByText('Not entered', { exact: true }).waitFor();
  await look('opening-card');
  await form.getByRole('button', { name: /Truck 1/ }).click();
  await form.getByText('Starting fuel, Truck 1').waitFor();
  await form.getByLabel('When').fill(`${start}T00:00`);
  await form.getByLabel('Odometer in km').fill('1000');
  await form.getByLabel(/Fuel in the tank/).fill('54');
  await form.getByLabel(/Last price/).fill('93');
  await form.getByLabel(/Rough mileage/).fill('8');
  await look('opening-truck');
  await button('Save').click();
  await page.getByText('Starting fuel saved for Truck 1.').waitFor();

  // The first trip is offered from where the truck's records begin.
  await page.goto(`${url}/trips`);
  await page.getByRole('button', { name: 'New trip' }).first().click();
  assert.equal(await form.getByLabel('Truck 1').isChecked(), true);
  assert.equal(await form.locator('[name=startedAt]').inputValue(), `${start}T00:00`);
  await button('Close').click();

  await page.goto(`${url}/trips?sift=due`);
  await page.getByRole('button', { name: /Town X to Town Y/ }).click();
  await look('opening-old-freight');
  await button('Freight received').click();
  await form.getByLabel('Amount received').fill('7000');
  await button('Save').click();
  await page.getByRole('button', { name: /Town X to Town Y.*₹5,000/ }).waitFor();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await button('Freight received').click();
  await form.getByLabel('Trip').selectOption({ label: 'Old freight, Town X to Town Y: ₹5,000 due' });
  await form.getByText('Freight received: Town X to Town Y').waitFor();
  await button('Close').click();

  await page.goto(`${url}/expenses#bills`);
  await page.getByRole('button', { name: /Tyre shop/ }).click();
  await button('Pay the rest').click();
  await form.getByLabel('Amount paid').fill('2000');
  await button('Save').click();
  await page.getByRole('button', { name: /Tyre shop.*₹6,000/ }).waitFor();
  await look('opening-bills');
  await page.goto(`${url}/expenses#fastag`);
  await page.getByText('No statement uploaded yet.').waitFor();

  await page.goto(url);
  await page.getByText('First month, incomplete').waitFor();
  assert.equal(await page.locator('.gain .huge').innerText(), '₹0');
  await look('opening-home');
  await page.getByRole('button', { name: 'Reports' }).click();
  await page.getByRole('button', { name: 'Why cash differs' }).click();
  await form.getByText('Old freight received').waitFor();
  await form.getByText('In ₹7,000, out ₹2,000').waitFor();
  await look('opening-cash');

  // Money written off by mistake can be taken back.
  await page.goto(`${url}/trips?sift=due`);
  await page.getByRole('button', { name: /Town X to Town Y/ }).click();
  await button('Will never come').click();
  await form.getByLabel('Reason').fill('Wet bags');
  await button('Save').click();
  await page.getByText('Written off: ₹5,000.').waitFor();
  await page.goto(`${url}/settings#start`);
  await open(/^Old freight/);
  await form.getByRole('button', { name: /Town X to Town Y/ }).click();
  await button('Edit').click();
  await form.getByLabel('Will never come').fill('0');
  await look('opening-write-off');
  await button('Save').click();
  await page.getByText('Old freight saved.').waitFor();
  await open(/^Old freight/);
  await form.getByRole('button', { name: /Town X to Town Y.*₹5,000/ }).waitFor();
});

screenTest('the owner says that the first full month matches, and Home stops saying it is being checked', async ({ page, url, look }) => {
  const send = async (method: string, path: string, data: object) => { const res = await page.request.fetch(url + path, { method, data, headers: { 'x-fast-fleet': '1' } }); assert.equal(res.status(), 200, await res.text()); };
  const last = firstDayOf(addDays(firstDayOf(dayInIndia(Date.now())), -1)), start = firstDayOf(addDays(last, -1));
  await send('POST', '/api/setup', OWNER);
  await send('POST', '/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG' });
  await send('PUT', '/api/opening', { startsOn: start });
  await page.goto(url);
  await page.getByText('Still being checked').waitFor();

  await page.goto(`${url}/settings#start`);
  const form = page.getByRole('dialog'), row = page.getByRole('button', { name: /First full month/ });
  await row.filter({ hasText: 'Not checked yet' }).click();
  await look('opening-match');
  await form.getByRole('button', { name: 'It matches' }).click();
  await row.filter({ hasText: 'Matches' }).waitFor();
  await page.goto(url);
  await page.getByText(/trips done/).first().waitFor();
  assert.equal(await page.getByText('Still being checked').count(), 0);
  await page.goto(`${url}/settings#start`);
  await row.click();
  await form.getByRole('button', { name: 'It does not match' }).click();
  await row.filter({ hasText: 'Not checked yet' }).waitFor();
});
