// The one shared script for testing screens. Each test runs twice, at phone and computer size, on an app of its own.
import { mkdirSync } from 'node:fs';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { chromium, type Browser, type Page } from 'playwright';
import { startApp } from './helpers.ts';
import type { Store } from '../lib/backups.ts';
import type { Tata } from '../lib/tata.ts';

const SIZES = {
  phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  computer: { viewport: { width: 1280, height: 800 } }
};
const FOLDER = fileURLToPath(new URL('../screenshots/', import.meta.url));
let browser: Promise<Browser> | undefined;
after(async () => { await (await browser)?.close(); });

type Screen = {
  page: Page; url: string; tata: Tata; size: keyof typeof SIZES;
  /** Checks that nothing runs off the side, and saves a picture in screenshots/ to look at. */
  look: (name: string) => Promise<void>;
};

/** Chooses the dates that Home, Past trips and Costs show. */
export async function chooseDates(page: Page, from: string, to: string) {
  const form = page.getByRole('dialog');
  await page.getByRole('button', { name: /change dates/ }).click();
  await page.getByRole('button', { name: 'From and To', exact: true }).click();
  await form.getByLabel('From').fill(from);
  await form.getByLabel('To').fill(to);
  await form.getByRole('button', { name: 'Show' }).click();
}

export function screenTest(name: string, run: (screen: Screen) => Promise<void>, store?: Store) {
  for (const size of Object.keys(SIZES) as (keyof typeof SIZES)[]) test(`${name} (${size})`, async t => {
    const { url, tata } = await startApp(t, { store });
    const context = await (await (browser ??= chromium.launch())).newContext({ ...SIZES[size], timezoneId: 'America/New_York' });
    t.after(() => context.close());
    context.setDefaultTimeout(5000);
    const page = await context.newPage(), problems: string[] = [];
    page.on('pageerror', e => problems.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/status of (400|409)/.test(m.text())) problems.push(m.text()); });
    mkdirSync(FOLDER, { recursive: true });
    await run({
      page, url, tata, size,
      look: async shot => {
        const over = await page.evaluate('[document.documentElement, ...document.querySelectorAll("main, dialog[open]")].filter(e => e.scrollWidth > e.clientWidth).map(e => e.tagName)');
        assert.deepEqual(over, [], `${shot} runs off the side of the screen`);
        await page.screenshot({ path: `${FOLDER}${shot}-${size}.png` });
      }
    });
    assert.deepEqual(problems, []);
  });
}
