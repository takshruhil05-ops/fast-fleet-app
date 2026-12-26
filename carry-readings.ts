// Brings the fuel app's saved Tata readings into this app's database. Stop Fast Fleet first; the fuel app may keep running. See HOSTING.md.
import { fileURLToPath } from 'node:url';
import { carryReadings } from './lib/carry.ts';
import { openDb } from './lib/db.ts';
import { recordsPlace } from './lib/places.ts';

if (!process.env.DATABASE_URL && !process.env.FAST_FLEET_DATA) { console.error('Say where to: set DATABASE_URL, or FAST_FLEET_DATA to the database folder.'); process.exit(1); }
const db = await openDb({ ...recordsPlace(), now: true });
try {
  const { found, added, unusable } = await carryReadings(db, process.argv[2] ?? fileURLToPath(new URL('../fuel-app/data/fuel.sqlite', import.meta.url)));
  console.log(`${found} readings in the fuel app: ${added} added, ${found - added - unusable} already here, ${unusable} without a usable time.`);
} finally { await db.close(); }
