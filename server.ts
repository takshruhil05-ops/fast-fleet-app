import { once } from 'node:events';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createApp } from './lib/app.ts';
import { openDb } from './lib/db.ts';
import { keychain } from './lib/keychain.ts';
import { Tata } from './lib/tata.ts';

const port = Number(process.env.PORT) || 4320;
const folder = process.env.FAST_FLEET_DATA || fileURLToPath(new URL('data/db', import.meta.url));

// The port guards the usual database folder, so a copy on another port needs a folder of its own.
if (port !== 4320 && !process.env.FAST_FLEET_DATA) {
  console.error('To use another port, also set FAST_FLEET_DATA to a separate folder.');
  process.exit(1);
}
// Takes the port before opening the database, because two copies using one database folder would damage it.
const holder = http.createServer((_req, res) => res.writeHead(503, { 'Retry-After': '1' }).end('Starting. Try again in a moment.'));
holder.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Fast Fleet may already be running: http://localhost:${port}` : e.message);
  process.exit(1);
});
holder.listen(port, '127.0.0.1');
await once(holder, 'listening');

const db = await openDb(folder);
const { TATA_HOST: host, TATA_CLIENT_ID: clientId, TATA_CLIENT_SECRET: clientSecret } = process.env;
const tata = new Tata({ db, ...(host && clientId && clientSecret ? { fixed: { host, clientId, clientSecret } } : process.platform === 'darwin' && { vault: keychain() }) });
const app = createApp({ db, allowSetup: process.env.FAST_FLEET_SETUP === '1', allowErase: process.env.FAST_FLEET_ERASE === '1', tata });
holder.removeAllListeners('request').on('request', (req, res) => app.emit('request', req, res));
console.log(`Fast Fleet is running: http://localhost:${port}`);
void tata.start();

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, async () => {
  holder.close();
  holder.closeAllConnections();
  await tata.stop();
  await db.close();
  process.exit(0);
});
