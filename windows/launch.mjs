// Starts Fast Fleet on Windows and opens it in the browser. If it already runs, only the browser opens.
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const home = process.env.LOCALAPPDATA;
if (!home) { console.error('Windows did not say where to keep the records.'); process.exit(1); }
process.env.FAST_FLEET_DATA ??= join(home, 'Fast Fleet', 'db');
process.env.FAST_FLEET_SETUP = '1';
const url = `http://localhost:${process.env.PORT || 4320}`;
const open = () => { if (process.platform === 'win32') spawn('rundll32', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' }).unref(); };
const runs = await fetch(`${url}/api/login`).then(async r => typeof (await r.json()).setup === 'boolean', () => false);
if (runs) { open(); process.exit(0); }
await import('./app/server.ts');
console.log('\nKeep this window open. Closing it stops Fast Fleet.');
open();
