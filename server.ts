import { once } from 'node:events';
import http from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './lib/app.ts';
import { openDb } from './lib/db.ts';
import { PhotoFiles } from './lib/photos.ts';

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

const db = await openDb(folder), photos = `${resolve(folder)}-photos`;
await new PhotoFiles(photos).clearUnused(db);
const app = createApp({ db, photos, allowSetup: process.env.FAST_FLEET_SETUP === '1' });
holder.removeAllListeners('request').on('request', (req, res) => app.emit('request', req, res));
console.log(`Fast Fleet is running: http://localhost:${port}`);

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, async () => {
  holder.close();
  holder.closeAllConnections();
  await db.close();
  process.exit(0);
});
