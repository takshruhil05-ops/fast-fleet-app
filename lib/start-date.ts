// When the business's records begin, and each truck's. Until the owner chooses a date, there is no limit.
import { Bad } from './bad.ts';
import type { Queryable } from './db.ts';
import { addDays, lastDayOf } from './cost-rules.js';
import { dayInIndia } from './expense-rules.js';
import { sayDay } from './fuel-rules.ts';

/** The start of a day in India. */
export const startOf = (day: string) => new Date(`${day}T00:00+05:30`).toISOString();

export const startDay = async (q: Queryable) => (await q.query<{ starts_on: string }>('SELECT starts_on FROM opening')).rows[0]?.starts_on ?? null;

/** The first month that every truck is in from beginning to end. The month of the start is never full: trips that were under way are not in it. */
export const firstFullMonth = (start: string) => { const from = addDays(lastDayOf(start), 1); return { from, to: lastDayOf(from) }; };

type Dated = {
  /** The column that says when it happened, and whether that is a day or a moment. */
  column: string; isDay: boolean;
  /** What one and many are called when they stand in the way of a later start date. A starting figure has none: it is asked for again. */
  names?: [one: string, many: string];
  /** Which of them stand in the way, if not all. `$1` is the new start. */
  where?: string;
};
/** Every record that may not be older than the start. Freight received is not one of them: an advance may come before its trip begins. */
const DATED: Partial<Record<string, Dated>> = {
  trip: { column: 'started_at', isDay: false, names: ['trip', 'trips'] },
  refill: { column: 'filled_at', isDay: false, names: ['refill', 'refills'] },
  expense: { column: 'spent_on', isDay: true, names: ['expense', 'expenses'] },
  payment: { column: 'paid_on', isDay: true, names: ['payment', 'payments'], where: 'expense_id IN (SELECT id FROM expense WHERE spent_on >= $1)' },
  driver_money: { column: 'sent_on', isDay: true, names: ['payment to a driver', 'payments to drivers'] },
  idle_period: { column: 'started_at', isDay: false, names: ['idle time', 'idle times'], where: 'ended_at IS DISTINCT FROM started_at' },
  old_payment: { column: 'paid_on', isDay: true, names: ['payment of old money', 'payments of old money'] },
  fuel_start: { column: 'at', isDay: false }, driver_opening: { column: 'as_of', isDay: true }
};
/** Refuses a record from before the start. */
export async function refuseEarly(q: Queryable, record: string, values: Record<string, unknown>) {
  const when = values[DATED[record]?.column ?? ''], first = when ? await startDay(q) : null;
  if (first && dayInIndia(when as string) < first) throw new Bad(`Records begin on ${sayDay(first)}. Leave out anything older.`);
}

/** Refuses a start date that something saved is older than. */
export async function refuseLateStart(q: Queryable, day: string) {
  const older: string[] = [];
  let total = 0;
  for (const [record, { column, isDay, names, where = 'true' }] of Object.entries(DATED) as [string, Dated][]) {
    if (!names) continue;
    const { n } = (await q.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${record} WHERE ${column} < $1 AND ${where}`, [isDay ? day : startOf(day)])).rows[0]!;
    if (n) older.push(`${n} ${names[n === 1 ? 0 : 1]}`);
    total += n;
  }
  if (total) throw new Bad(`${new Intl.ListFormat('en-GB').format(older)} ${total === 1 ? 'is' : 'are'} from before ${sayDay(day)}. Delete ${total === 1 ? 'it' : 'them'} first, or choose an earlier date.`);
}
/** Refuses a start date while a trip began before its own truck's starting fuel: its tolls until then would be on no trip. */
export async function refuseEarlyTrips(q: Queryable) {
  const trip = (await q.query<{ name: string; from_place: string; to_place: string }>(
    `SELECT b.name, t.from_place, t.to_place FROM ${TRUCK_BEGINS} b JOIN trip t ON t.truck_id = b.truck_id WHERE b.entered AND t.started_at < b.at ORDER BY t.started_at, t.id LIMIT 1`)).rows[0];
  if (trip) throw new Bad(`${trip.from_place} to ${trip.to_place} began before ${trip.name}'s starting fuel. Correct one of the two dates first.`);
}

/** The first moment of the start date, in a query. */
export const START_AT = "(SELECT starts_on::timestamp AT TIME ZONE 'Asia/Kolkata' FROM opening)";
/** When each truck's records begin: as its starting figures say, but never before the start of the business. No rows until that is chosen. */
export const TRUCK_BEGINS = `(SELECT k.id AS truck_id, k.name, greatest(s.at, ${START_AT}) AS at, s.at >= ${START_AT} AS entered
  FROM truck k CROSS JOIN opening o LEFT JOIN fuel_start s ON s.truck_id = k.id)`;
type Begins = { truck_id: number; name: string; at: string; /** Its starting figures are in, so `at` is the owner's own time. */ entered: boolean | null };
export const truckBegins = async (q: Queryable, truckId: number) => (await q.query<Begins>(`SELECT * FROM ${TRUCK_BEGINS} b WHERE truck_id = $1`, [truckId])).rows[0] ?? null;
