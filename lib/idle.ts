// Idle time: a truck without a load for days. What it costs then is the truck's own, and the next trip begins after it.
import { Bad } from './bad.ts';
import type { Db, Queryable } from './db.ts';
import { updateTolls } from './fastag.ts';
import type { Person } from './people.ts';
import { readId, readReason, readTime, thisMinute, type Input } from './read.ts';
import { transact, type Save } from './records.ts';

/** After this long without moving, marking the truck idle is suggested. */
const STILL_DAYS = 3;
type Idle = { id: number; truck_id: number; started_at: string; ended_at: string | null };

/** A truck's idle time since its last trip, if any. */
const sinceLastTrip = async (q: Queryable, truckId: number) => (await q.query<Idle>(
  `SELECT i.* FROM idle_period i WHERE i.truck_id = $1 AND i.ended_at IS DISTINCT FROM i.started_at
     AND NOT EXISTS (SELECT 1 FROM trip t WHERE t.truck_id = $1 AND (t.ended_at IS NULL OR t.ended_at > i.started_at)) ORDER BY i.started_at DESC LIMIT 1`, [truckId])).rows[0] ?? null;

/** When the next trip begins because of idle time, or null when there was none. */
export async function afterIdle(q: Queryable, truckId: number) {
  const idle = await sinceLastTrip(q, truckId);
  return idle && (idle.ended_at ?? thisMinute());
}
/** Ends a truck's idle time where a running trip begins. */
export async function cutIdle(tx: Queryable, save: Save, truckId: number, at: string) {
  for (const { id, started_at } of (await tx.query<Idle>('SELECT * FROM idle_period WHERE truck_id = $1 AND (ended_at IS NULL OR ended_at > $2)', [truckId, at])).rows)
    await save({ record: 'idle_period', id, values: { ended_at: at > started_at ? at : started_at }, reason: 'A trip began' });
}

type Truck = { id: number; name: string; fuel: 'CNG' | 'Diesel'; bhatta: number | null; tata: boolean; ended_at: string | null; running: boolean; moved_at: string | null };
/** The trucks, with their idle time since the last trip and whether to suggest marking one idle. */
export async function parkedTrucks(q: Queryable) {
  const trucks = (await q.query<Truck>(
    `SELECT k.id, k.name, k.fuel, k.bhatta, k.tata_from IS NOT NULL AND k.tata_until IS NULL AS tata,
       (SELECT max(ended_at) FROM trip WHERE truck_id = k.id) AS ended_at, EXISTS (SELECT 1 FROM trip WHERE truck_id = k.id AND ended_at IS NULL) AS running,
       CASE WHEN k.tata_from IS NOT NULL AND k.tata_until IS NULL THEN (SELECT min(at) FROM tata_reading r WHERE r.registration = k.registration
         AND r.odometer_km >= (SELECT max(odometer_km) FROM tata_reading m WHERE m.registration = k.registration) - 1) END AS moved_at
     FROM truck k ORDER BY k.id`)).rows, long = new Date(Date.now() - STILL_DAYS * 86_400_000).toISOString();
  return Promise.all(trucks.map(async ({ ended_at, running, moved_at, ...truck }) => {
    const idle = running ? null : await sinceLastTrip(q, truck.id), still = [ended_at, moved_at, idle?.ended_at ?? null];
    return { ...truck, idle, suggest_idle: !running && ended_at !== null && !(idle && !idle.ended_at) && still.every(at => at === null || at <= long) };
  }));
}

export const saveIdle = (db: Db, person: Person, input: Input, id?: number) => transact(db, person, async (tx, save) => {
  const old = id === undefined ? undefined : (await tx.query<Idle>('SELECT * FROM idle_period WHERE id = $1 FOR UPDATE', [id])).rows[0];
  if (id !== undefined && !old) throw new Bad('That idle time was not found.');
  const truck_id = old?.truck_id ?? readId(input.truckId, 'That truck was not found.');
  if (!truck_id) throw new Bad('Choose the truck.');
  const started_at = readTime(input.startedAt, 'the truck became idle') ?? old?.started_at;
  if (!started_at) throw new Bad('Enter the date and time the truck became idle.');
  const ended_at = input.remove ? started_at : readTime(input.endedAt, 'the idle time ended');
  if (ended_at && ended_at < started_at) throw new Bad('Idle time cannot end before it starts.');
  const during = 'truck_id = $1 AND ($3::timestamptz IS NULL OR started_at < $3) AND (ended_at IS NULL OR ended_at > $2)', times = [truck_id, started_at, ended_at];
  if (!input.remove && (await tx.query(`SELECT 1 FROM trip WHERE ${during}`, times)).rows.length) throw new Bad('The truck was still on a trip then.');
  if (!input.remove && (await tx.query(`SELECT 1 FROM idle_period WHERE ${during} AND ended_at IS DISTINCT FROM started_at AND id IS DISTINCT FROM $4`, [...times, id ?? null])).rows.length) throw new Bad('This truck is already marked idle then.');
  const saved = await save({ record: 'idle_period', id, values: { truck_id, started_at, ended_at }, reason: readReason(input) });
  await updateTolls(tx, save, truck_id, `idle time was ${old ? 'changed' : 'marked'}`);
  return saved;
});
