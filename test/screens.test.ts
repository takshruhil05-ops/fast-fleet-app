import assert from 'node:assert/strict';
import { OWNER } from './helpers.ts';
import { screenTest } from './screens.ts';

screenTest('the owner creates a login, signs out and logs in again', async ({ page, url, look }) => {
  await page.goto(url);
  await page.getByRole('heading', { name: 'Create your login' }).waitFor();
  await look('login-first-time');
  await page.getByLabel('Name').fill(OWNER.username);
  await page.getByLabel('Password', { exact: true }).fill(OWNER.password);
  await page.getByLabel('Password again').fill('something else');
  await page.getByRole('button', { name: 'Create login' }).click();
  await page.getByText('The two passwords are different.').waitFor();
  await page.getByLabel('Password again').fill(OWNER.password);
  await page.getByRole('button', { name: 'Create login' }).click();
  await page.getByRole('heading', { name: 'Home' }).waitFor();

  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('heading', { name: 'Log in' }).waitFor();
  await look('login');
  await page.goBack();
  await page.getByRole('heading', { name: 'Log in' }).waitFor();
  await page.getByLabel('Name').fill(OWNER.username);
  await page.getByLabel('Password', { exact: true }).fill('wrong password');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByText('The name or password is wrong.').waitFor();
  await page.getByLabel('Password', { exact: true }).fill(OWNER.password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('heading', { name: 'Home' }).waitFor();
});

async function logIn(page: import('playwright').Page, url: string) {
  await page.request.post(url + '/api/setup', { data: OWNER, headers: { 'x-fast-fleet': '1' } });
  await page.goto(url);
}

screenTest('four tabs sit at the bottom, and Home has nothing to add', async ({ page, url, look }) => {
  await logIn(page, url);
  const tabs = page.getByRole('navigation', { name: 'Main' }), height = page.viewportSize()!.height;
  assert.deepEqual(await tabs.getByRole('link').allInnerTexts(), ['Home', 'Trips', 'Fuel', 'Expenses']);
  for (const name of ['Trips', 'Fuel', 'Expenses', 'Home']) {
    await tabs.getByRole('link', { name }).click();
    await page.getByRole('heading', { name, level: 1 }).waitFor();
    assert.equal(await tabs.locator('[aria-current=page]').innerText(), name);
    const box = (await tabs.boundingBox())!;
    assert.equal(Math.round(box.y + box.height), height, `${name}: tabs touch the bottom`);
    await look(`tab-${name.toLowerCase()}`);
  }
  assert.equal(await page.getByRole('button').count(), 0);
});

screenTest('trucks and drivers are added and edited in Settings', async ({ page, url, look }) => {
  await logIn(page, url);
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByText('No trucks yet').waitFor();
  const form = page.getByRole('dialog'), save = form.getByRole('button', { name: 'Save' });

  await page.getByRole('button', { name: 'Add truck' }).click();
  await form.getByLabel('Name').fill('Truck 1');
  await form.getByLabel('Truck number').fill('hr00 t 0001');
  await save.click();
  await form.getByText('Choose CNG or Diesel.').waitFor();
  await form.getByLabel('CNG').check();
  await form.getByLabel(/Full tank/).fill('75.5');
  await look('settings-truck-form');
  await save.click();
  await page.getByRole('button', { name: /Truck 1.*HR00T0001.*CNG.*75\.5 kg/ }).waitFor();

  await page.getByRole('button', { name: 'Add driver' }).click();
  await form.getByLabel('Name').fill('<b>Driver A</b>');
  await form.getByLabel('Drives').selectOption('Truck 1');
  await save.click();
  await page.getByRole('button', { name: /<b>Driver A<\/b>.*Drives Truck 1/ }).waitFor();

  await page.getByRole('button', { name: /HR00T0001/ }).click();
  await form.getByLabel(/Full tank/).fill('80');
  await form.getByLabel(/Reason/).fill('New cylinder');
  await save.click();
  await page.getByRole('button', { name: /80 kg/ }).click();
  await form.getByText('Change history').click();
  await form.getByText('Full tank: 75.5 kg → 80 kg').waitFor();
  await form.getByText('New cylinder').waitFor();
  await look('settings-truck-history');
  await form.getByRole('button', { name: 'Close' }).click();
  await look('settings');
});
