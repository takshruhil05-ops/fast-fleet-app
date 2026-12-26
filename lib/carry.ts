// Brings the readings of the older fuel app over. Tata keeps no history, so they exist nowhere else.
import { DatabaseSync } from 'node:sqlite';
import type { Db } from './db.ts';
import { updateFuel } from './fuel.ts';
import { saveReading } from './readings.ts';
import { transact } from './records.ts';
import { parseReading } from './tata-rules.ts';

/** `path` is the fuel app's database. It is only read, also while that app is running. Doing this again adds only what is new. */
export async function carryReadings(db: Db, path: string) {
  const old = new DatabaseSync(path, { readOnly: true });
  try {
    const readings = old.prepare('SELECT raw, received, last_seen FROM reading ORDER BY event_utc').all() as { raw: string; received: number; last_seen: number }[];
    const calls = old.prepare('SELECT at, kind, status FROM api_call').all() as { at: number; kind: string; status: number }[];
    return await transact(db, null, 'automatic', async (tx, save) => {
      const count = async () => (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM tata_reading')).rows[0]!.n, before = await count(), trucks = new Set<string>();
      const there = async (r: { registration: string; at: number }) => (await tx.query('SELECT 1 FROM tata_reading WHERE registration = $1 AND at = $2', [r.registration, new Date(r.at).toISOString()])).rows.length > 0;
      let unusable = 0, already = 0;
      for (const { raw, received, last_seen } of readings) {
        const reading = parseReading(JSON.parse(raw), received);
        if (!reading) { unusable++; continue; }
        if (await there(reading)) already++;
        await saveReading(tx, reading, received);
        if (last_seen > received) await saveReading(tx, reading, last_seen); // a parked truck repeats one reading for hours
        trucks.add(reading.registration);
      }
      // They tell a silent truck from an app that was off, and they count towards Tata's hourly limit.
      for (const c of calls) await tx.query('INSERT INTO tata_call (at, status, login) SELECT $1::timestamptz, $2::int, $3::boolean WHERE NOT EXISTS (SELECT 1 FROM tata_call WHERE at = $1::timestamptz AND login = $3::boolean)', [new Date(c.at).toISOString(), c.status, c.kind === 'login']);
      for (const { id } of (await tx.query<{ id: number }>('SELECT id FROM truck WHERE registration = ANY($1) ORDER BY id', [[...trucks]])).rows) await updateFuel(tx, save, id, 'the fuel app\'s readings were added');
      return { found: readings.length, added: await count() - before, already, unusable };
    });
  } finally { old.close(); }
}
