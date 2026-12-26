// Opens the app with made-up trucks and a pretend Tata server, to try the Tata screens. Nothing is saved, and the real Tata is never contacted.
import { execFile } from 'node:child_process';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../lib/app.ts';
import { openDb } from '../lib/db.ts';
import { Tata } from '../lib/tata.ts';
import { fakeTata, LOGIN, snapshot } from './fake-tata.ts';
import { OWNER, Visitor } from './helpers.ts';

const MIN = 60_000, db = await openDb(), fake = await fakeTata(), tata = new Tata({ db, otherAppRuns: async () => true }), app = createApp({ db, allowSetup: true, tata });
app.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? 'The Tata demo is already open in another window. Close that window, then try again.' : e.message);
  process.exit(1);
});
await new Promise<void>(resolve => { app.listen(Number(process.env.PORT) || 4330, '127.0.0.1', resolve); });
// Not "localhost": the browser would mix up this login and its saved password with the real app's.
const url = `http://127.0.0.1:${(app.address() as AddressInfo).port}`, owner = new Visitor(url);
const send = async (method: string, path: string, body: object) => { const res = await owner.send(method, path, body); if (res.status !== 200) throw new Error(`${path}: ${res.text}`); };

/** Minutes ago, as Indian time in a form. */
const ago = (minutes: number) => new Date(Date.now() - minutes * MIN + 5.5 * 60 * MIN).toISOString().slice(0, 16);
await send('POST', '/api/setup', OWNER);
await send('POST', '/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '90', tata: 'on' });
await send('POST', '/api/drivers', { name: 'Driver A', truckId: '1' });
await send('PUT', '/api/trucks/1/fuel-start', { at: ago(1500), odometer: '81000', quantity: '72', price: '92', mileage: '8' });
const load = { truckId: '1', source: 'FR8', freight: '32000', feeKept: 'on' };
await send('POST', '/api/trips', { ...load, from: 'Town A', to: 'Town B', startedAt: ago(1500) });
await send('POST', '/api/unloading', { truckId: '1', endedAt: ago(300), bhatta: '1500' });
await send('POST', '/api/trips', { ...load, from: 'Town B', to: 'Town C', startedAt: ago(300) });

// The first trip: 320 km, a refill Tata sees, 320 km more. The second has run since then, and goes on while this is open.
const rest = { ignitionOn: false, speed: 0 }, drive = { ignitionOn: true, speed: 50 };
type Step = [ago: number, percent: number, km: number, driving?: boolean];
const steps: Step[] = [[1500, 80, 81000], [1495, 80, 81000]];
for (let i = 1; i <= 40; i++) steps.push([1490 - i * 10, 80 - i * 1.25, 81000 + i * 8, true]);
steps.push([1080, 30, 81320], [1070, 85, 81320], [1065, 85, 81320]);
for (let i = 1; i <= 40; i++) steps.push([1055 - i * 10, 85 - i * 1.25, 81320 + i * 8, true]);
steps.push([310, 35, 81640], [300, 35, 81640]);
for (let i = 1; i <= 14; i++) steps.push([300 - i * 20, 35 - i, 81640 + i * 6, true]);
for (const [minutes, percent, km, driving] of steps) await tata.save([snapshot(ago(minutes), percent, km, driving ? drive : rest)], Date.now() - (minutes - 1) * MIN);
// Truck 2 loses fuel while it stands, and pays more at the pump than the pump showed.
const second = (minutes: number, percent: number, km: number, driving?: boolean) => snapshot(ago(minutes), percent, km, { registrationNumber: 'HR00T0002', ...(driving ? drive : rest) });
await send('POST', '/api/trucks', { name: 'Truck 2', registration: 'HR00T0002', fuel: 'CNG', fullTank: '90', tata: 'on' });
await send('PUT', '/api/trucks/2/fuel-start', { at: ago(1500), odometer: '52000', quantity: '72', price: '92', mileage: '8' });
await send('POST', '/api/trips', { ...load, truckId: '2', from: 'Town D', to: 'Town E', startedAt: ago(1500) });
const stood: Step[] = [[1500, 80, 52000], [1495, 80, 52000]];
for (let i = 1; i <= 20; i++) stood.push([1490 - i * 10, 80 - i * 1.25, 52000 + i * 8, true]);
stood.push([1280, 55, 52160], [1275, 55, 52160], [1270, 55, 52160], [1200, 35, 52160], [1195, 35, 52160], [1190, 35, 52160], [1100, 90, 52160], [1095, 90, 52160], [1090, 90, 52160]);
for (const [minutes, percent, km, driving] of stood) await tata.save([second(minutes, percent, km, driving)], Date.now() - (minutes - 1) * MIN);
await send('POST', '/api/refills', { truckId: '2', quantity: '49.5', pump: '4554', paid: '4600', gapOk: true, filledAt: ago(1100) });
// Papers to renew: one expired, one in its last week, and one with more time.
const inDays = (days: number) => ago(-days * 24 * 60).slice(0, 10);
for (const [truckId, kind, days] of [['1', 'insurance', -3], ['1', 'pollution', 5], ['2', 'permit', 12], ['2', 'fitness', 200]] as const) await send('POST', '/api/papers', { truckId, kind, expiresOn: inDays(days), active: 'on' });
const began = Date.now();
Object.defineProperty(fake, 'vehicles', { get: () => { const gone = (Date.now() - began) / MIN; return [snapshot(ago(0), Math.max(5, 21 - gone * 0.1), Math.round(81724 + gone * 0.7), drive), second(0, 90, 52160)]; } });
await tata.start();
await send('POST', '/api/tata/connect', { host: fake.host, ...LOGIN });

// Opening /try logs in, so there is no password to type.
const [pages] = app.listeners('request') as ((req: IncomingMessage, res: ServerResponse) => void)[];
app.removeAllListeners('request').on('request', (req, res) => {
  if (req.url === '/try') res.writeHead(302, { Location: '/', 'Set-Cookie': `${owner.cookie}; Path=/; HttpOnly; SameSite=Strict` }).end();
  else pages!(req, res);
});
if (process.env.TRY_OPEN) execFile('open', [`${url}/try`]);

console.log(`\nTry Tata with made-up trucks: ${url}/try\nIt logs you in by itself.\n\nNothing here is saved. Close this window when you are done.`);
