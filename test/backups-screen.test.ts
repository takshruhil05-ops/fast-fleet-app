import type { Store } from '../lib/backups.ts';
import { OWNER } from './helpers.ts';
import { screenTest } from './screens.ts';

const files = new Map<string, Buffer>(), box = { broken: false };
const store: Store = {
  put: async (name, bytes) => { if (box.broken) throw new Error('made-up trouble'); files.set(name, bytes); },
  get: async name => files.get(name)!, list: async () => [...files.keys()], remove: async name => { files.delete(name); }
};

screenTest('the owner makes a backup, tests it, and Home tells when one fails', async ({ page, url, look }) => {
  files.clear();
  box.broken = false;
  await page.request.post(`${url}/api/setup`, { data: OWNER, headers: { 'x-fast-fleet': '1' } });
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
  await card.getByText(/^Tested .* matched: ₹0\.$/).waitFor();
  await card.scrollIntoViewIfNeeded();
  await look('settings-backup');
  await home();
  if (await page.getByRole('link', { name: 'Open Settings' }).count()) throw new Error('Home still asks for something.');

  box.broken = true;
  await page.goto(`${url}/settings`);
  await card.getByRole('button', { name: 'Back up now' }).click();
  await card.getByText('The backup could not be made.').first().waitFor();
  await home();
  await page.getByText(/Backup failed\. Last good one: \d/).waitFor();
  await look('home-backup-failed');
}, store);
