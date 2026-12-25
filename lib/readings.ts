// The saved Tata readings. They are kept by the truck's number, because Tata can send a truck before it is in Settings.
import type { Queryable } from './db.ts';
import { gaugePercent, type Reading } from './tata-rules.ts';

const ms = (column: string) => `(extract(epoch FROM ${column}) * 1000)::float8 AS ${column.replace(/_?at$/, '') || 'at'}`;
type Row = Omit<Reading, 'percent'> & { level: number | null };

/** Every reading of one truck, oldest first. */
export async function loadReadings(q: Queryable, registration: string): Promise<Reading[]> {
  const { rows } = await q.query<Row>(
    `SELECT id, ${ms('at')}, ${ms('received_at')}, ${ms('seen_at')}, level, capacity, odometer_km, ignition, speed FROM tata_reading WHERE registration = $1 ORDER BY tata_reading.at`, [registration]);
  return rows.map(({ level, ...r }) => ({ ...r, percent: gaugePercent(level, r.capacity) }));
}

/** Saves a reading. One that Tata has sent before only notes that it was seen again. */
export const saveReading = (q: Queryable, r: { registration: string; at: number; level: number | null; capacity: number | null; odometer_km: number | null; ignition: boolean | null; speed: number | null }, received: number) => q.query(
  `INSERT INTO tata_reading (registration, at, received_at, seen_at, level, capacity, odometer_km, ignition, speed) VALUES ($1, $2, $3, $3, $4, $5, $6, $7, $8)
   ON CONFLICT (registration, at) DO UPDATE SET seen_at = greatest(tata_reading.seen_at, excluded.seen_at)`,
  [r.registration, new Date(r.at).toISOString(), new Date(received).toISOString(), r.level, r.capacity, r.odometer_km, r.ignition, r.speed]);

/** When Tata last answered, or null. */
export const lastAnswer = async (q: Queryable) => (await q.query<{ at: string | null }>('SELECT max(at) AS at FROM tata_call WHERE status IN (200, 207) AND NOT login')).rows[0]!.at;
