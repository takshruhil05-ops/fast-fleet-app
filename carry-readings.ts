// Brings the fuel app's saved Tata readings into this app's database. Stop Fast Fleet first; the fuel app may keep running. See HOSTING.md.
import { fileURLToPath } from 'node:url';
import { carryReadings } from './lib/carry.ts';
import { bringUpTo } from './lib/db.ts';
import { openForCommand } from './lib/places.ts';

const db = await openForCommand();
try {
  await bringUpTo(db);
  const { found, added, already, unusable } = await carryReadings(db, process.argv[2] ?? fileURLToPath(new URL('../fuel-app/data/fuel.sqlite', import.meta.url)));
  console.log(`${found} readings in the fuel app: ${added} added, ${already} already here, ${unusable} without a truck number or time.`);
  if (found !== added + already + unusable) { console.error('THESE DO NOT ADD UP. Keep the fuel app running.'); process.exitCode = 1; }
} finally { await db.close(); }
