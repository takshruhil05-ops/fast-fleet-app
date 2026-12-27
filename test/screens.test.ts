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
  await page.getByRole('heading', { name: 'Profit' }).waitFor();

  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('heading', { name: 'Log in' }).waitFor();
  await look('login');
  assert.equal(await page.getByLabel('Name').inputValue(), ''); // nobody asked to be remembered
  await page.goBack();
  await page.getByRole('heading', { name: 'Log in' }).waitFor();
  await page.getByLabel('Name').fill(OWNER.username);
  await page.getByLabel('Password', { exact: true }).fill('wrong password');
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByText('The name or password is wrong.').waitFor();
  await page.getByLabel('Show password').check();
  assert.equal(await page.getByLabel('Password', { exact: true }).getAttribute('type'), 'text');
  await page.getByLabel('Remember me').check();
  await page.getByLabel('Password', { exact: true }).fill(OWNER.password);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('heading', { name: 'Profit' }).waitFor();
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('heading', { name: 'Log in' }).waitFor();
  assert.equal(await page.getByLabel('Name').inputValue(), OWNER.username);
  assert.equal(await page.getByLabel('Password', { exact: true }).inputValue(), '');
});

async function logIn(page: import('playwright').Page, url: string) {
  await page.request.post(url + '/api/setup', { data: OWNER, headers: { 'x-fast-fleet': '1' } });
  await page.goto(url);
}

screenTest('the menu leads to every page, and only its Add button enters anything from Home', async ({ page, url, size, look }) => {
  await logIn(page, url);
  const menu = page.getByRole('navigation', { name: 'Main' }), height = page.viewportSize()!.height;
  assert.deepEqual(await menu.getByRole('link').allInnerTexts(), ['Home', 'Trucks', 'Expenses', 'Settings']);
  for (const [name, heading] of [['Trucks', 'Trucks'], ['Expenses', 'Expenses'], ['Settings', 'Settings'], ['Home', /so far/]] as const) {
    await menu.getByRole('link', { name }).click();
    await page.getByRole('heading', { name: heading, level: 1 }).waitFor();
    assert.equal(await menu.locator('[aria-current=page]').innerText(), name);
    if (size === 'phone') { const box = (await menu.boundingBox())!; assert.equal(Math.round(box.y + box.height), height, `${name}: the menu touches the bottom`); }
    await look(`menu-${name.toLowerCase()}`);
  }
  assert.equal(await page.locator('main').getByRole('button', { name: /add|new|save|enter/i }).count(), 0);
});

screenTest('the Add window opens every entry from any page, goes back, and shows what was saved', async ({ page, url, look }) => {
  await logIn(page, url);
  await page.request.post(url + '/api/trucks', { data: { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG' }, headers: { 'x-fast-fleet': '1' } });
  const form = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await look('add');
  for (const [name, heading] of [['Refill', 'Add refill'], ['Freight received', 'Freight received'], ['Unloading complete', 'Unloading complete'], ['Expense', 'Add expense'], ['Money to driver', 'Money to driver'], ['New trip', 'New trip']] as const) {
    await form.getByRole('button', { name }).click();
    await form.getByRole('heading', { name: heading }).waitFor();
    await form.getByRole('button', { name: 'Back' }).click();
    await form.getByRole('heading', { name: 'Add', exact: true }).waitFor();
  }
  await form.getByRole('button', { name: 'New trip' }).click();
  await form.getByLabel('Truck 1').check();
  await form.getByLabel('From').fill('Town A');
  await form.getByLabel('To', { exact: true }).fill('Town B');
  await form.getByLabel('Transporter').check();
  await form.getByLabel(/Full freight/).fill('20000');
  await form.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Trip started: Town A to Town B.').waitFor();
  await page.getByRole('link', { name: /Truck 1.*Running/ }).waitFor(); // Home itself has the new trip
});

screenTest('trucks and drivers are added and edited in Settings', async ({ page, url, look }) => {
  await logIn(page, url);
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByText('No trucks yet.').waitFor();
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

  await page.getByRole('button', { name: /^Drivers/ }).click();
  await page.getByRole('button', { name: 'Add driver' }).click();
  await form.getByLabel('Name').fill('<b>Driver A</b>');
  await form.getByLabel('Drives').selectOption('Truck 1');
  await save.click();
  await page.getByRole('button', { name: /<b>Driver A<\/b>.*Drives Truck 1/ }).waitFor();

  await page.getByRole('button', { name: /^Trucks/ }).click();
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

screenTest('a saved entry is never reported as lost when only the list fails to reload', async ({ page, url }) => {
  await logIn(page, url);
  await page.goto(url + '/settings#drivers');
  await page.getByRole('button', { name: 'Add driver' }).click();
  await page.route('**/api/settings', route => route.fulfill({ status: 400, json: { error: 'Made-up failure.' } }));
  await page.getByRole('dialog').getByLabel('Name').fill('Driver A');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await page.getByText('Saved. Reload the page to see it.').waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  await page.reload();
  await page.getByText('Made-up failure.').waitFor();
});

screenTest('the history keeps the unit a tank had at the time', async ({ page, url }) => {
  await logIn(page, url);
  const send = (method: string, path: string, data: object) => page.request.fetch(url + path, { method, data, headers: { 'x-fast-fleet': '1' } });
  const truck = { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '75' };
  await send('POST', '/api/trucks', truck);
  await send('PUT', '/api/trucks/1', { ...truck, fullTank: '80' });
  await send('PUT', '/api/trucks/1', { ...truck, fuel: 'Diesel', fullTank: '300' });
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /HR00T0001/ }).click();
  await page.getByText('Change history').click();
  await page.getByText('Full tank: 80 kg → 300 litres').waitFor();
  await page.getByText('Full tank: 75 kg → 80 kg').waitFor();
});

screenTest('a likely duplicate driver is asked about before it is added', async ({ page, url, look }) => {
  await logIn(page, url);
  await page.goto(url + '/settings#drivers');
  const form = page.getByRole('dialog'), drivers = page.getByRole('button', { name: /Driver A/ });
  const add = async () => {
    await page.getByRole('button', { name: 'Add driver' }).click();
    await form.getByLabel('Name').fill('Driver A');
    await form.getByRole('button', { name: 'Save' }).click();
  };
  await add();
  await drivers.waitFor();
  await add();
  await form.getByText('Is this the same one?').waitFor();
  await look('settings-same-driver');
  await form.getByRole('button', { name: 'Yes, do not add' }).click();
  assert.equal(await drivers.count(), 1);
  await add();
  await form.getByRole('button', { name: 'No, add it' }).click();
  await drivers.nth(1).waitFor();
});
