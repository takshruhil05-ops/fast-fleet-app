import { memoryStore, OWNER } from './helpers.ts';
import { screenTest } from './screens.ts';

const { box, store } = memoryStore(), { files } = box;

screenTest('the owner makes a backup, tests it, and Home tells when one fails', async ({ page, url, look }) => {
  files.clear();
  box.broken = false;
  await page.request.post(`${url}/api/setup`, { data: OWNER, headers: { 'x-fast-fleet': '1' } });
  await page.request.post(`${url}/api/trucks`, { data: { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG' }, headers: { 'x-fast-fleet': '1' } });
  const card = page.locator('#backup'), home = async () => { await page.goto(url); await page.getByText('Profit per truck').waitFor(); };
  await page.goto(`${url}/settings`);
  await card.getByText('No backup yet.').waitFor();
  await card.getByRole('button', { name: 'Back up now' }).click();
  await page.getByText('Backed up.').waitFor();
  await home();
  await page.getByText('Backup test is due').waitFor();
  await look('home-backup');
  await page.getByRole('link', { name: 'Open Settings' }).click();
  await card.getByRole('button', { name: 'Test the backup' }).click();
  await card.getByText(/^Tested .*\. It works\.$/).waitFor();
  await card.scrollIntoViewIfNeeded();
  await look('settings-backup');
  await home();
  if (await page.getByRole('link', { name: 'Open Settings' }).count()) throw new Error('Home still asks for something.');

  box.broken = true;
  await page.goto(`${url}/settings`);
  await card.getByRole('button', { name: 'Back up now' }).click();
  await card.getByText('The backup could not be made.').waitFor();
  await home();
  await page.getByText(/Backup failed\. Last good one: \d/).waitFor();
  await look('home-backup-failed');
}, store);
