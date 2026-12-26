// Idle time: a truck without a load for days. What it costs then is the truck's own, and the next trip begins after it.
import { Bad } from './bad.ts';
import type { Db, Queryable } from './db.ts';
import { updateTolls } from './fastag.ts';
import { loadLimits } from './limits.ts';
import type { Person } from './people.ts';
import { readId, readReason, readTime, thisMinute, type Input } from './read.ts';
import { transact, type Save } from './records.ts';
import { TRUCK_BEGINS } from './start-date.ts';

type Idle = { id: number; truck_id: number; started_at: string; ended_at: string | null };

/** A truck's idle time since its last trip, if any. It begins no earlier than that trip ended, also when the unloading was corrected later. */
const sinceLastTrip = async (q: Queryable, truckId: number) => (await q.query<Idle>(
  `SELECT i.id, i.truck_id, greatest(i.started_at, l.ended_at) AS started_at, i.ended_at FROM idle_period i, (SELECT max(ended_at) AS ended_at, bool_or(ended_at IS NULL) AS running FROM trip WHERE truck_id = $1) l
   WHERE i.truck_id = $1 AND i.ended_at IS DISTINCT FROM i.started_at AND l.running IS NOT TRUE AND (i.ended_at IS NULL OR l.ended_at IS NULL OR i.ended_at > l.ended_at) ORDER BY i.started_at DESC LIMIT 1`, [truckId])).rows[0] ?? null;

/** When the next trip begins because of idle time, or null when there was none. */
export async function afterIdle(q: Queryable, truckId: number) {
  const idle = await sinceLastTrip(q, truckId);
  return idle && (idle.ended_at ?? thisMinute());
}
const BEGAN = 'A trip began', INSIDE = 'A trip was added inside the idle time', ON_TRIP = 'The truck was on a trip';
/** Ends a truck's idle time where a trip begins. Idle time from after that may still follow the trip, which only its end can tell: when `until` gives that, what is left after it stays idle. */
export async function cutIdle(tx: Queryable, save: Save, truckId: number, at: string, until: string | null = null) {
  if (until) await dropIdle(tx, save, truckId, at, until, true);
  for (const { id, ended_at } of (await tx.query<Idle>('SELECT id, ended_at FROM idle_period WHERE truck_id = $1 AND started_at < $2 AND (ended_at IS NULL OR ended_at > $2)', [truckId, at])).rows) {
    await save({ record: 'idle_period', id, values: { ended_at: at }, reason: BEGAN });
    if (until && (!ended_at || ended_at > until)) await save({ record: 'idle_period', values: { truck_id: truckId, started_at: until, ended_at }, reason: INSIDE });
  }
}
/** Takes out idle time that began during a trip which has ended. With `keepRest`, what lasted longer than the trip begins at its end. */
export async function dropIdle(tx: Queryable, save: Save, truckId: number, from: string, to: string, keepRest = false) {
  for (const { id, started_at, ended_at } of (await tx.query<Idle>('SELECT id, started_at, ended_at FROM idle_period WHERE truck_id = $1 AND started_at >= $2 AND started_at < $3 AND ended_at IS DISTINCT FROM started_at', [truckId, from, to])).rows)
    await save({ record: 'idle_period', id, values: keepRest && (!ended_at || ended_at > to) ? { started_at: to } : { ended_at: started_at }, reason: ON_TRIP });
}

/** Undoes what a deleted trip did to idle time, unless a person has changed that idle time since. Other trips still come first. */
export async function giveBackIdle(tx: Queryable, save: Save, truckId: number, from: string, to: string | null) {
  const reason = 'The trip was deleted';
  const cut = (await tx.query<Idle & { old_values: Partial<Idle> | null }>(
    `SELECT i.*, c.old_values FROM idle_period i JOIN LATERAL (SELECT old_values, reason FROM change WHERE record = 'idle_period' AND record_id = i.id ORDER BY id DESC LIMIT 1) c ON true
     WHERE i.truck_id = $1 AND ((c.reason = '${BEGAN}' AND i.ended_at = $2) OR (c.reason = '${INSIDE}' AND i.started_at = $3)
       OR (c.reason = '${ON_TRIP}' AND (i.started_at = $3 OR (i.ended_at = i.started_at AND i.started_at >= $2 AND i.started_at < $3))))
     ORDER BY c.old_values IS NOT NULL, i.id`, [truckId, from, to])).rows; // the part split off goes first, because a truck is idle only once at a time
  for (const { id, started_at, old_values } of cut) await save({ record: 'idle_period', id, values: old_values ?? { ended_at: started_at }, reason });
  if (cut.length) for (const t of (await tx.query<{ started_at: string; ended_at: string | null }>('SELECT started_at, ended_at FROM trip WHERE truck_id = $1 ORDER BY started_at', [truckId])).rows) await cutIdle(tx, save, truckId, t.started_at, t.ended_at);
}

type Truck = { id: number; name: string; fuel: 'CNG' | 'Diesel'; bhatta: number | null; tata: boolean; /** Where its first trip begins, once its starting figures are in. */ begins_at: string | null; ended_at: string | null; running: boolean; moved_at: string | null };
/** Every idle time of the trucks that was not taken out. */
export const loadIdle = async (q: Queryable) => (await q.query<Idle>('SELECT id, truck_id, started_at, ended_at FROM idle_period WHERE ended_at IS DISTINCT FROM started_at ORDER BY started_at')).rows;

/** The trucks, with their idle time since the last trip and whether to suggest marking one idle. */
export async function parkedTrucks(q: Queryable) {
  const trucks = (await q.query<Truck>(
    `SELECT k.id, k.name, k.fuel, k.bhatta, k.tata_from IS NOT NULL AND k.tata_until IS NULL AS tata, (SELECT at FROM ${TRUCK_BEGINS} b WHERE b.truck_id = k.id AND b.entered) AS begins_at,
       (SELECT max(ended_at) FROM trip WHERE truck_id = k.id) AS ended_at, EXISTS (SELECT 1 FROM trip WHERE truck_id = k.id AND ended_at IS NULL) AS running,
       CASE WHEN k.tata_from IS NOT NULL AND k.tata_until IS NULL THEN (SELECT min(at) FROM tata_reading r WHERE r.registration = k.registration
         AND r.odometer_km >= (SELECT max(odometer_km) FROM tata_reading m WHERE m.registration = k.registration) - 1) END AS moved_at
     FROM truck k ORDER BY k.id`)).rows, { stillDays } = await loadLimits(q), long = new Date(Date.now() - stillDays * 86_400_000).toISOString();
  return Promise.all(trucks.map(async ({ ended_at, running, moved_at, ...truck }) => {
    const idle = running ? null : await sinceLastTrip(q, truck.id), still_since = [ended_at, moved_at, idle?.ended_at ?? null].filter(at => at !== null).sort().at(-1) ?? null;
    return { ...truck, idle, still_since, suggest_idle: !running && ended_at !== null && !(idle && !idle.ended_at) && still_since! <= long };
  }));
}

/** A truck is not idle during a trip, nor twice at once. `id` is the idle time being changed, if any. */
export async function refuseIdle(q: Queryable, truckId: number, from: string, to: string | null, id: number | null = null) {
  const during = 'truck_id = $1 AND ($3::timestamptz IS NULL OR started_at < $3) AND (ended_at IS NULL OR ended_at > $2)', times = [truckId, from, to];
  if ((await q.query(`SELECT 1 FROM trip WHERE ${during}`, times)).rows.length) throw new Bad('The truck was still on a trip then.');
  if ((await q.query(`SELECT 1 FROM idle_period WHERE ${during} AND ended_at IS DISTINCT FROM started_at AND id IS DISTINCT FROM $4`, [...times, id])).rows.length) throw new Bad('This truck is already marked idle then.');
}

export const saveIdle = (db: Db, person: Person, input: Input, id?: number) => transact(db, person, input, async (tx, save) => {
  const old = id === undefined ? undefined : (await tx.query<Idle>('SELECT * FROM idle_period WHERE id = $1 FOR UPDATE', [id])).rows[0];
  if (id !== undefined && !old) throw new Bad('That idle time was not found.');
  const truck_id = old?.truck_id ?? readId(input.truckId, 'That truck was not found.');
  if (!truck_id) throw new Bad('Choose the truck.');
  const started_at = readTime(input.startedAt, 'the truck became idle') ?? old?.started_at;
  if (!started_at) throw new Bad('Enter the date and time the truck became idle.');
  const ended_at = readTime(input.endedAt, 'the idle time ended');
  if (ended_at && ended_at < started_at) throw new Bad('Idle time cannot end before it starts.');
  await refuseIdle(tx, truck_id, started_at, ended_at, id);
  const saved = await save({ record: 'idle_period', id, values: { truck_id, started_at, ended_at }, reason: readReason(input) });
  await updateTolls(tx, save, truck_id, `idle time was ${old ? 'changed' : 'marked'}`);
  return saved;
});
