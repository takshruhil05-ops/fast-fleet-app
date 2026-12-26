// Puts a backup into an empty database: after a loss, or to move the records from the Mac to the server. See HOSTING.md.
// node restore.ts latest | <name in the storage, such as daily/2026-01-31.gz> | <a file on this computer>
import { readFile } from 'node:fs/promises';
import { profitOf, restoreCopy } from './lib/copies.ts';
import { openPlace } from './lib/db.ts';
import { backupStore, recordsPlace } from './lib/places.ts';

const which = process.argv[2];
if (!which) { console.error('Say which backup: latest, its name, or a file.'); process.exit(1); }
if (!process.env.DATABASE_URL && !process.env.FAST_FLEET_DATA) { console.error('Say where to: set DATABASE_URL, or FAST_FLEET_DATA to a new folder.'); process.exit(1); }

const store = backupStore(), inStorage = async (name: string) => { if (!store) throw new Error('The backup storage is not set.'); return store.get(name); };
const latest = async () => (await store?.list() ?? []).filter(n => n.startsWith('daily/')).sort().at(-1);
const name = which === 'latest' ? await latest() : which;
if (!name) { console.error('There is no backup.'); process.exit(1); }
const copy = /^(daily|monthly)\//.test(name) ? await inStorage(name) : await readFile(name);

const db = await openPlace({ ...recordsPlace(), now: true });
try {
  const { from, to, profit } = await restoreCopy(db, copy), now = await profitOf(db, { from, to }), rupees = (paise: number) => (paise / 100).toLocaleString('en-IN');
  console.log(`Restored ${name}. Profit ${from} to ${to}: ₹${rupees(now)}, and ₹${rupees(profit)} when the backup was made.${now === profit ? '' : ' THEY DIFFER.'}`);
  if (now !== profit) process.exitCode = 1;
} finally { await db.close(); }
