import { once } from 'node:events';
import http from 'node:http';
import { createApp } from './lib/app.ts';
import { Backups } from './lib/backups.ts';
import { openDb } from './lib/db.ts';
import { keychain } from './lib/keychain.ts';
import { backupStore, hosted, recordsPlace } from './lib/places.ts';
import { secretsFrom } from './lib/tata-client.ts';
import { Tata } from './lib/tata.ts';
import { windowsVault } from './lib/windows-vault.ts';

const port = Number(process.env.PORT) || 4320;
const place = recordsPlace(), testCopy = process.env.FAST_FLEET_TEST_COPY === '1';
// The test copy has another address, because the browser would mix up its login with the real app's.
const url = `http://${testCopy ? '127.0.0.1' : 'localhost'}:${port}`;

// The port guards the usual database folder, so a copy on another port needs a folder of its own.
if (place.folder && port !== 4320 && !process.env.FAST_FLEET_DATA) {
  console.error('To use another port, also set FAST_FLEET_DATA to a separate folder.');
  process.exit(1);
}
// Takes the port before opening the database, because two copies using one database folder would damage it.
const holder = http.createServer((_req, res) => res.writeHead(503, { 'Retry-After': '1' }).end('Starting. Try again in a moment.'));
holder.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Fast Fleet may already be running: ${url}` : e.message);
  process.exit(1);
});
holder.listen(port, hosted ? '0.0.0.0' : '127.0.0.1');
await once(holder, 'listening');

const db = await openDb(place);
const fixed = secretsFrom(process.env);
const tata = new Tata({ db, testCopy, ...(testCopy ? {} : fixed.length ? { fixed } : process.platform === 'darwin' ? { vault: keychain() } : process.platform === 'win32' && place.folder ? { vault: windowsVault(`${place.folder}-tata.key`) } : {}) });
const backups = new Backups({ db, place, store: backupStore() });
const app = createApp({ db, hosted, testCopy, backups, allowSetup: !hosted && process.env.FAST_FLEET_SETUP === '1', allowErase: process.env.FAST_FLEET_ERASE === '1', tata });
holder.removeAllListeners('request').on('request', (req, res) => app.emit('request', req, res));
console.log(hosted ? 'Fast Fleet is running.' : `Fast Fleet is running: ${url}`);
void tata.start();
backups.start();

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  holder.close();
  holder.closeAllConnections();
  await tata.stop();
  await backups.stop();
  await db.close();
  process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, stop);
// The Mac app holds the other end of this. It closes when that app is gone, also after a crash.
if (process.env.FAST_FLEET_WINDOW === '1') process.stdin.on('end', stop).resume();
