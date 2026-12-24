import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { OWNER } from './helpers.ts';
import { screenTest } from './screens.ts';

async function openExpenses(page: Page, url: string) {
  const send = (path: string, data: object) => page.request.post(url + path, { data, headers: { 'x-fast-fleet': '1' } });
  await send('/api/setup', OWNER);
  await send('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG' });
  await send('/api/trucks', { name: 'Truck 2', registration: 'HR00T0002', fuel: 'CNG' });
  await send('/api/drivers', { name: 'Driver A', truckId: '1' });
  const load = { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000', feeKept: 'on', startedAt: '2026-01-05T08:00' };
  await send('/api/trips', load);
  await send('/api/unloading', { truckId: '1', endedAt: '2026-01-07T18:30' });
  await send('/api/trips', { ...load, from: 'Town B', to: 'Town C', startedAt: '2026-01-07T18:30' });
  await page.goto(url + '/expenses');
  return { form: page.getByRole('dialog'), save: page.getByRole('dialog').getByRole('button', { name: 'Save' }) };
}
/** A made-up picture, larger than the app keeps. */
async function picture(page: Page, words: string) {
  const data = await page.evaluate(`(() => {
    const c = document.createElement('canvas'); c.width = 3000; c.height = 2250;
    const d = c.getContext('2d'); d.fillStyle = '#f4efe0'; d.fillRect(0, 0, 3000, 2250); d.fillStyle = '#234'; d.font = '150px sans-serif';
    ${JSON.stringify(words)}.split('|').forEach((line, i) => d.fillText(line, 200, 300 + i * 260));
    return c.toDataURL('image/png').split(',')[1];
  })()`) as string;
  return { name: 'made-up.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') };
}

screenTest('a part-paid repair is saved with its photo, and the rest is paid', async ({ page, url, size, look }) => {
  const { form, save } = await openExpenses(page, url);
  await look('expenses-empty');
  await page.getByRole('button', { name: 'Add expense' }).click();
  await form.locator('[name=truckId]').selectOption('Truck 1');
  await form.getByLabel('What for').selectOption('Mechanic and repair (मिस्त्री / मरम्मत)');
  await form.getByLabel('Full amount').fill('18500');
  await form.getByLabel('Driver', { exact: true }).check();
  assert.equal(await form.getByLabel('Which driver paid?').locator('option:checked').innerText(), 'Driver A');
  await form.getByLabel('Business').check();
  assert.equal(await form.getByLabel('Which driver paid?').isVisible(), false);
  await form.getByLabel('Only part is paid so far').check();
  await form.getByLabel('Paid now').fill('8500');
  await form.getByText('Lowers Truck 1\'s monthly profit, not the trip\'s. Left to pay: ₹10,000.').waitFor();
  await form.getByLabel('Add bill or photo').setInputFiles(await picture(page, 'BILL|18500'));
  const photo = form.getByRole('img', { name: 'Bill or photo' });
  await photo.waitFor();
  assert.deepEqual(await photo.evaluate(async (i: any) => { await i.decode(); return [i.naturalWidth, i.naturalHeight]; }), [2000, 1500]);
  await look('expense-new');
  if (size === 'phone') { await form.getByText('More details').click(); await form.getByLabel('Note').scrollIntoViewIfNeeded(); await look('expense-new-more'); }
  await save.click();
  await page.getByText('Expense saved: Mechanic and repair').waitFor();
  await page.getByRole('heading', { name: 'Bills left to pay ₹10,000' }).waitFor();
  await look('expenses-list');

  await page.getByRole('button', { name: /Mechanic and repair.*Full bill ₹18,500/ }).click();
  await look('expense-details');
  await form.getByRole('button', { name: 'Pay the rest' }).click();
  assert.equal(await form.getByLabel('Amount paid').inputValue(), '10000');
  await form.getByLabel('Amount paid').fill('10001');
  await save.click();
  await form.getByText('Only ₹10,000 is left on this bill.').waitFor();
  await form.getByLabel('Amount paid').fill('10000');
  await form.getByText('After: ₹0.').waitFor();
  await look('expense-pay');
  await save.click();
  await page.getByText('No bills are waiting to be paid.').waitFor();
});

screenTest('a diary page is typed with its photo, and a line goes to another trip', async ({ page, url, size, look }) => {
  const { form, save } = await openExpenses(page, url), photo = await picture(page, 'loading 100|border 200|parking 400|bulb 1010|Total 1716');
  await page.getByRole('button', { name: 'Diary page' }).click();
  await form.getByLabel('Add diary photo').setInputFiles(photo);
  const shown = form.getByRole('img', { name: 'Diary page' });
  await shown.waitFor();
  await form.getByRole('button', { name: 'Turn the photo' }).click();
  for (let i = 0; i < 3; i++) await form.getByRole('button', { name: 'Turn the photo' }).click();
  await form.getByRole('button', { name: 'Make the photo larger' }).click();
  await form.getByRole('button', { name: 'Make the photo smaller' }).click();
  await form.locator('[name=tripId]').selectOption({ index: 2 });
  assert.equal(await form.locator('[name=driverId] option:checked').innerText(), 'Driver A');
  assert.equal(await form.getByLabel('Date', { exact: true }).inputValue(), '2026-01-07');

  const line = (n: number) => form.getByRole('group', { name: `Line ${n}`, exact: true });
  const type = async (n: number, words: string, what: string, amount: string) => {
    await line(n).getByLabel('Driver\'s words').fill(words);
    await line(n).getByLabel('What for').selectOption({ label: what });
    await line(n).getByLabel('Amount').fill(amount);
  };
  await type(1, 'loading', 'Loading (लोडिंग)', '100');
  await type(2, 'बॉर्डर', 'Border / en-route (बॉर्डर)', '200');
  await type(3, 'parking', 'Parking (पार्किंग)', '400');
  await line(3).getByLabel('Trip of this line').selectOption({ index: 1 });
  await type(4, 'headlight bulb', 'Bulbs (बल्ब)', '1010');
  await line(4).getByLabel('Unclear').check();
  await line(4).getByLabel('Amount').press('Enter');
  await line(5).waitFor();
  await line(4).getByRole('button', { name: 'Split' }).click();
  assert.equal(await line(5).getByLabel('Driver\'s words').inputValue(), 'headlight bulb');
  await line(5).getByRole('button', { name: 'Remove line' }).click();
  await form.getByLabel(/Total the driver wrote/).fill('1716');
  await form.getByText('The driver wrote ₹1,716: ₹6 more than the lines.').waitFor();

  const a = (await form.locator('.viewer').boundingBox())!, b = (await line(1).boundingBox())!;
  if (size === 'phone') assert.ok(a.y + a.height <= b.y, 'the photo is above the lines');
  else assert.ok(a.x + a.width <= b.x && a.y < b.y + b.height && b.y < a.y + a.height, 'the photo is beside the lines');
  await look('diary-new');
  await form.getByText('6 more than the lines').scrollIntoViewIfNeeded();
  await look('diary-new-end');
  page.once('dialog', d => d.dismiss());
  await form.getByRole('button', { name: 'Close' }).click();
  await save.click();
  await page.getByText('Diary page saved.').waitFor();
  await look('expenses-diary');

  await page.getByRole('button', { name: /Town A to Town B.*4 lines.*₹6 more than the lines.*1 line unclear/ }).click();
  await shown.waitFor();
  assert.equal(await line(3).getByLabel('Trip of this line').locator('option:checked').innerText(), 'Truck 1: Town B to Town C, 7 Jan 2026');
  await line(1).getByLabel('Trip of this line').selectOption({ index: 1 });
  await save.click();
  await page.getByText('Diary page changed.').waitFor();
  await page.getByRole('button', { name: /Loading.*Town B to Town C/ }).waitFor();

  // The same photo again: the warning says where it is, and does not stop anything.
  await page.getByRole('button', { name: 'Diary page', exact: true }).click();
  await form.getByLabel('Add diary photo').setInputFiles(photo);
  await form.getByText('This photo is already used on: Diary page, Truck 1, Town A to Town B, 7 Jan 2026.').waitFor();
  await look('photo-repeated');
});

screenTest('a category is added and renamed in Settings, and offered in the form', async ({ page, url, look }) => {
  const { form, save } = await openExpenses(page, url);
  await page.goto(url + '/settings');
  await page.getByRole('button', { name: 'Add category' }).click();
  await form.getByLabel('Trip cost').check();
  await form.getByLabel('Name', { exact: true }).fill('Weighing');
  await form.getByLabel(/Hindi name/).fill('कांटा');
  await save.click();
  await page.locator('summary', { hasText: 'Trip costs' }).click();
  await page.getByRole('button', { name: 'Weighing कांटा' }).click();
  await form.getByLabel('Name', { exact: true }).fill('Weighbridge');
  await save.click();
  await page.getByRole('button', { name: 'Weighbridge कांटा' }).waitFor();
  await look('settings-categories');
  await page.goto(url + '/expenses');
  await page.getByRole('button', { name: 'Add expense' }).click();
  await form.getByLabel('What for').selectOption('Weighbridge (कांटा)');
});

screenTest('a photo that fails to send stops the save, and is not lost without a word', async ({ page, url }) => {
  const { form, save } = await openExpenses(page, url);
  await page.getByRole('button', { name: 'Add expense' }).click();
  await form.locator('[name=truckId]').selectOption('Truck 1');
  await form.getByLabel('What for').selectOption('Parts (पार्ट्स)');
  await form.getByLabel('Full amount').fill('500');
  await form.getByLabel('Business').check();
  let answer: 'fail' | 'send' = 'fail';
  await page.route('**/api/photos', async r => { await new Promise(done => setTimeout(done, 300)); await (answer === 'fail' ? r.fulfill({ status: 400, json: { error: 'That photo is too large.' } }) : r.continue()); });
  await form.getByLabel('Add bill or photo').setInputFiles(await picture(page, 'BILL'));
  await save.click();
  await form.getByText('A photo was not added.').waitFor();
  answer = 'send';
  await form.getByLabel('Add bill or photo').setInputFiles(await picture(page, 'BILL'));
  await save.click();
  await form.getByText('Look at it, then press Save again.').waitFor();
  await form.getByRole('img', { name: 'Bill or photo' }).waitFor();
  await save.click();
  await page.getByText('Expense saved: Parts').waitFor();
});
