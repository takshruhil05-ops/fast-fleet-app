// When the business's records begin, and each truck's. Until the owner chooses a date, there is no limit.
import { Bad } from './bad.ts';
import type { Queryable } from './db.ts';
import { dayInIndia } from './expense-rules.js';
import { sayDay } from './fuel-rules.ts';

/** The start of a day in India. */
export const startOf = (day: string) => new Date(`${day}T00:00+05:30`).toISOString();

export const startDay = async (q: Queryable) => (await q.query<{ starts_on: string }>('SELECT starts_on FROM opening')).rows[0]?.starts_on ?? null;

/** The column that says when each kind of record happened. Freight received is not one of them: an advance may come before its trip begins. */
const DATED: Partial<Record<string, string>> = {
  trip: 'started_at', refill: 'filled_at', expense: 'spent_on', payment: 'paid_on', driver_money: 'sent_on', idle_period: 'started_at', fuel_start: 'at', old_payment: 'paid_on', driver_opening: 'as_of'
};
/** Refuses a record from before the start. */
export async function refuseEarly(q: Queryable, record: string, values: Record<string, unknown>) {
  const when = values[DATED[record] ?? ''], first = when ? await startDay(q) : null;
  if (first && dayInIndia(when as string) < first) throw new Bad(`Records begin on ${sayDay(first)}. Leave out anything older.`);
}

const NAMES = { trip: 'trip', refill: 'refill', expense: 'expense', payment: 'payment', driver_money: 'payment to a driver', idle_period: 'idle time', old_payment: 'payment of old money', driver_opening: 'driver balance' };
/** Refuses a start date that something saved is older than. A truck's own starting figures may be older: they are asked for again. */
export async function refuseLateStart(q: Queryable, day: string) {
  const older: string[] = [];
  for (const [record, name] of Object.entries(NAMES)) {
    const { n } = (await q.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${record} WHERE ${DATED[record]} < $1${record === 'idle_period' ? ' AND ended_at IS DISTINCT FROM started_at' : record === 'payment' ? ' AND expense_id IN (SELECT id FROM expense WHERE spent_on >= $2)' : ''}`,
      [DATED[record]!.endsWith('_on') || DATED[record] === 'as_of' ? day : startOf(day), ...(record === 'payment' ? [day] : [])])).rows[0]!;
    if (n) older.push(`${n} ${n === 1 ? name : name === 'payment to a driver' ? 'payments to drivers' : name === 'payment of old money' ? 'payments of old money' : `${name}s`}`);
  }
  if (older.length) throw new Bad(`${new Intl.ListFormat('en-GB').format(older)} ${older.length === 1 && older[0]!.startsWith('1 ') ? 'is' : 'are'} from before ${sayDay(day)}. Delete them first, or choose an earlier date.`);
}

/** When each truck's records begin: as its starting figures say, but never before the start of the business. No rows until that is chosen. */
export const TRUCK_BEGINS = `(SELECT k.id AS truck_id, k.name, greatest(s.at, o.starts_on::timestamp AT TIME ZONE 'Asia/Kolkata') AS at, s.at >= o.starts_on::timestamp AT TIME ZONE 'Asia/Kolkata' AS entered
  FROM truck k CROSS JOIN opening o LEFT JOIN fuel_start s ON s.truck_id = k.id)`;
type Begins = { truck_id: number; name: string; at: string; /** Its starting figures are in, so `at` is the owner's own time. */ entered: boolean | null };
export const truckBegins = async (q: Queryable, truckId: number) => (await q.query<Begins>(`SELECT * FROM ${TRUCK_BEGINS} b WHERE truck_id = $1`, [truckId])).rows[0] ?? null;
