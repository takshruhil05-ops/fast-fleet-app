import assert from 'node:assert/strict';
import { fakeTata, LOGIN, parked, snapshot } from './fake-tata.ts';
import { OWNER } from './helpers.ts';
import { screenTest } from './screens.ts';

screenTest('Tata is connected, fills in a trip, and the real bill replaces the refill it found', async ({ page, url, tata, size, look }) => {
  const fake = await fakeTata(), form = page.getByRole('dialog');
  const send = (method: string, path: string, data: object) => page.request.fetch(url + path, { method, data, headers: { 'x-fast-fleet': '1' } });
  try {
    await send('POST', '/api/setup', OWNER);
    await send('POST', '/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '90' });
    await page.goto(url + '/settings#tata');
    await page.getByText('Not connected.').waitFor();
    await page.getByRole('button', { name: 'Add API key' }).click();
    await form.getByLabel('API address').fill(fake.host);
    await form.getByLabel('Client ID').fill(LOGIN.clientId);
    await form.getByLabel('Client secret').fill('wrong');
    await form.getByRole('button', { name: 'Connect', exact: true }).click();
    await form.getByText('Tata refused the login').waitFor();
    await look('tata-connect');
    await form.getByLabel('Client secret').fill(LOGIN.clientSecret);
    await form.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.getByText('API key added.').waitFor();
    await page.getByRole('button', { name: /Truck 1.*Off/ }).click();
    await form.getByLabel('Uses Tata').check();
    await look('truck-tata');
    await form.getByRole('button', { name: 'Save' }).click();
    await page.getByRole('button', { name: /Truck 1.*On/ }).waitFor();
    // A second key, for two more trucks. Its address is the first one's.
    for (const n of [2, 3]) await send('POST', '/api/trucks', { name: `Truck ${n}`, registration: `HR00T000${n}`, fuel: 'CNG', fullTank: '90', tata: 'on' });
    const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 16);
    fake.vehicles = [snapshot('2026-01-05T07:00', 80, 1000)];
    fake.others['made-up-id-2'] = [2, 3].map(n => snapshot(today, 60, 5000, { registrationNumber: `HR00T000${n}` }));
    await page.getByRole('button', { name: 'Add API key' }).click();
    await form.getByLabel('Client ID').fill('made-up-id-2');
    await form.getByLabel('Client secret').fill(LOGIN.clientSecret);
    await form.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.getByRole('button', { name: /API key 2.*Truck 2, Truck 3.*On/ }).waitFor();
    await page.getByRole('button', { name: /^Truck 3.*API key 2.*On/ }).waitFor();
    await look('settings-tata');
    // One key that stopped is named on Home by its trucks.
    await page.route('**/api/tata', async route => { const res = await route.fetch(), json = await res.json(); Object.assign(json.keys[1], { silent: true, error: 'Tata did not answer. Check the internet.' }); await route.fulfill({ response: res, json: { ...json, silent: true } }); });
    await page.goto(url);
    await page.getByRole('alert').filter({ hasText: /No data for Truck 2, Truck 3 since .*Tata did not answer/ }).waitFor();
    await look('home-key-stopped');
    await page.unroute('**/api/tata');
    await page.goto(url + '/settings#tata');
    await page.getByRole('button', { name: /API key 2.*Truck 2, Truck 3/ }).click();
    await look('tata-key');
    await form.getByRole('button', { name: 'Remove' }).click();
    await form.getByText('Truck 2, Truck 3. Readings stop').waitFor();
    await look('tata-key-remove');
    await form.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.getByText('API key removed.').waitFor();
    await page.getByText('Not on any API key.').first().waitFor();
    for (const n of [2, 3]) await send('PUT', `/api/trucks/${n}`, { name: `Truck ${n}`, registration: `HR00T000${n}`, fuel: 'CNG', fullTank: '90' });

    await send('PUT', '/api/trucks/1/fuel-start', { at: '2026-01-05T08:00', odometer: '1000', quantity: '72', price: '90', mileage: '8' });
    await send('POST', '/api/trips', { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000', startedAt: '2026-01-05T08:00' });
    await send('POST', '/api/unloading', { truckId: '1', endedAt: '2026-01-07T18:30' });
    for (const v of [...parked('2026-01-05T08:00', 80, 1000), ...parked('2026-01-06T10:00', 30, 1400), ...parked('2026-01-06T10:20', 90, 1400), ...parked('2026-01-07T18:30', 40, 1800)])
      await tata.save([v], Date.parse(`${String(v.eventDateTime).slice(0, 19)}Z`) + 60_000);

    await page.getByRole('link', { name: 'Trucks' }).click();
    await page.getByRole('button', { name: /Truck 1.*40%/ }).waitFor();
    await page.locator('.big-truck').getByText('36 kg', { exact: true }).waitFor();
    assert.equal(await page.getByText('Can go').count(), 0);
    await look('fuel-tata');
    const all = async () => { await page.goto(url); await page.getByRole('button', { name: 'View all' }).click(); };
    await all();
    await form.getByRole('button', { name: /Refill without bill.*Truck 1.*54 kg/ }).click();
    await form.getByRole('link', { name: 'Enter the bill' }).click();
    assert.equal(await form.getByLabel('Odometer in km').inputValue(), '1400');
    assert.equal(await form.locator('[name=filledAt]').inputValue(), '2026-01-06T10:20');
    await form.getByLabel('Quantity in kg').fill('54');
    await form.getByLabel('Amount on the pump').fill('5130');
    await look('refill-tata');
    // Typed for the wrong hour, it asks.
    if (size === 'phone') await form.getByText('More details').click();
    await form.locator('[name=filledAt]').fill('2026-01-06T14:00');
    await form.getByRole('button', { name: 'Save' }).click();
    await form.getByText('Is this the same one?').waitFor();
    assert.ok(await form.getByRole('button', { name: 'Yes, the same one' }).evaluate(b => b.getBoundingClientRect().bottom <= innerHeight), 'the answers are on the screen');
    await look('refill-same');
    await form.getByRole('button', { name: 'Yes, the same one' }).click();
    await page.getByText('Refill saved: 54 kg for Truck 1.').waitFor();
    await page.getByRole('button', { name: 'Fuel balance' }).click();
    await form.getByText('Left in the tank').waitFor();
    assert.equal(await form.getByText('live, estimated').count(), 0); // the real bill has set the scale
    await look('fuel-tata-balance');
    await form.getByRole('button', { name: 'Close' }).click();

    await page.goto(url + '/trips?trip=1');
    await page.locator('.am', { hasText: 'Fuel ₹8,250 90 kg' }).waitFor();
    await page.getByText(/2 days, 800 km/).waitFor();
    await page.getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: 'History' }).click();
    await form.getByText('Fuel figure: estimated → settled').waitFor();
    await look('trip-tata');
    await form.getByRole('button', { name: 'Close' }).click();
    await all();
    assert.equal(await form.getByText(/refill found/).count(), 0);
    assert.equal(await form.getByText('No Tata data').count(), 0);

    // Fuel that rises while driving is told in kg, with its possible cause.
    await send('POST', '/api/trips', { truckId: '1', from: 'Town B', to: 'Town C', source: 'FR8', freight: '32000', startedAt: '2026-01-08T07:00' });
    for (const [time, percent, km] of [['08:00', 40, 1805], ['08:06', 39, 1810], ['08:12', 60, 1815], ['08:18', 60, 1820]] as const) {
      const v = snapshot(`2026-01-08T${time}`, percent, km, { ignitionOn: true, speed: 50 });
      await tata.save([v], Date.parse(`${String(v.eventDateTime).slice(0, 19)}Z`) + 60_000);
    }
    await all();
    await form.getByRole('button', { name: /Fuel rose.*Truck 1.*19 kg.*8 Jan.*while driving\. Possible cause: closed cylinder opened\./ }).waitFor();
    await look('fuel-rose');

    // Below 20% the card says how far the truck can still go.
    for (const v of parked('2026-01-08T20:00', 15, 2100)) await tata.save([v], Date.parse(`${String(v.eventDateTime).slice(0, 19)}Z`) + 60_000);
    await page.goto(url + '/trips');
    await page.getByRole('button', { name: /Truck 1.*15%/ }).waitFor();
    await page.getByText(/Can go about \d+0 km/).waitFor();
    await look('fuel-low');
  } finally { fake.close(); }
});
