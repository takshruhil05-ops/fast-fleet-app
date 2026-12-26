// The one place that changes a saved record. It writes the change history in the same step, so neither happens without the other.
import { Bad } from './bad.ts';
import { ClosedTrips, reasonOf } from './closed-trips.ts';
import type { Db, Queryable } from './db.ts';
import type { Person } from './people.ts';
import { updateProfits } from './profit.ts';
import type { Input } from './read.ts';
import { refuseEarly } from './start-date.ts';

/** Table names. They go straight into SQL, so they never come from what a person typed. */
export type RecordName = 'truck' | 'driver' | 'trip' | 'trip_line' | 'freight_receipt' | 'expense' | 'payment' | 'refill' | 'fuel_start' | 'statement' | 'top_up' | 'fastag' | 'toll' | 'salary' | 'driver_money' | 'monthly_cost' | 'idle_period' | 'review_limits' | 'review_check' | 'paper' | 'opening' | 'driver_opening' | 'old_money' | 'old_payment';
type Value = string | number | boolean | null;
export type Values = Record<string, Value>;

const CLASHES: Record<string, string> = {
  truck_name: 'Another truck already has this name.',
  truck_registration: 'Another truck already has this number.',
  driver_truck: 'That truck already has a driver. Change that driver\'s truck first.',
  driver_truck_exists: 'That truck was not found.',
  trip_truck_exists: 'That truck was not found.',
  trip_driver_exists: 'That driver was not found.',
  expense_truck_exists: 'That truck was not found.',
  payment_driver_exists: 'That driver was not found.',
  driver_money_driver_exists: 'That driver was not found.',
  refill_truck_exists: 'That truck was not found.',
  refill_driver_exists: 'That driver was not found.',
  fuel_start_truck_exists: 'That truck was not found.',
  fastag_truck_exists: 'That truck was not found.',
  fastag_tag_vehicle_key: 'This tag is already saved.',
  toll_truck_exists: 'That truck was not found.',
  monthly_cost_truck_exists: 'That truck was not found.',
  idle_truck_exists: 'That truck was not found.',
  idle_now: 'This truck is already marked idle.',
  driver_opening_driver_exists: 'That driver was not found.',
  old_payment_driver_exists: 'That driver was not found.',
  paper_truck_exists: 'That truck was not found.',
  paper_once: 'This truck already has that paper.',
  review_check_once: 'This was already checked.'
};

export type Change = {
  record: RecordName; id?: number; values: Values; reason?: string | null;
  /** For a new entry: when it happened. Closed trips that ended before then follow it without a question. */
  happened?: string;
};
export type Save = (change: Change) => Promise<{ id: number }>;
/** A whole saved record, as the database writes it in JSON. */
export type Row = Values & { id: number };
/** Moves a record out of its table and back in, with the same id. Only `bin.ts` uses these. */
type Move = { remove: (record: RecordName, id: number, reason: string | null) => Promise<void>; putBack: (record: RecordName, row: Row, reason: string | null) => Promise<void> };

/** What a change that may alter a trip's profit is called in the trip's history, or null for any other change. */
function profitCause({ record, id, values, reason }: Change, done = id === undefined ? 'added' : 'changed') {
  if (record === 'trip') return reason || `The trip was ${done}`;
  if (record === 'trip_line') return `An extra or deduction was ${done}`;
  return record === 'expense' ? `${values.diary ? 'The diary total' : 'An expense'} was ${done}` : null;
}

/** `person` is null for what the app does by itself, such as after new Tata readings. `input` is what the person sent, or 'automatic' when closed trips follow without a reason.
 * Runs checks and changes together: if anything in `run` throws, none of it is saved. The profit of closed trips then follows, once for all the changes. */
export async function transact<T>(db: Db, person: Person | null, input: Input | 'automatic', run: (tx: Queryable, save: Save, move: Move) => Promise<T>) {
  try {
    return await db.transaction(async tx => {
      const closed = new ClosedTrips(), why = input === 'automatic' ? null : reasonOf(input);
      let cause: string | null = null;
      const save: Save = async change => {
        cause ??= profitCause(change);
        const { id, old, changed } = await write(tx, person, change);
        closed.saw(change, old, changed);
        return { id };
      };
      const moved = async (record: RecordName, row: Row, reason: string | null, deleted: boolean) => {
        await log(tx, person, record, row.id, { deleted: !deleted }, { deleted }, reason);
        closed.moved(record, row, deleted);
        cause ??= profitCause({ record, values: row }, deleted ? 'deleted' : 'restored');
      };
      const result = await run(tx, save, {
        remove: async (record, id, reason) => moved(record, (await tx.query<{ row: Row }>(`DELETE FROM ${record} x WHERE id = $1 RETURNING to_jsonb(x) AS row`, [id])).rows[0]!.row, reason, true),
        putBack: async (record, row, reason) => {
          await refuseEarly(tx, record, row);
          const names = Object.keys(row).map(c => `"${c}"`).join(', ');
          await tx.query(`INSERT INTO ${record} (${names}) OVERRIDING SYSTEM VALUE SELECT ${names} FROM jsonb_populate_record(NULL::${record}, $1)`, [row]);
          await moved(record, row, reason, false);
        }
      });
      if (cause) await updateProfits(tx, save, why && !(cause as string).includes(why) ? `${cause}. ${why}` : cause);
      if (input !== 'automatic') await closed.askWhy(tx, input);
      return result;
    });
  }
  catch (e) {
    const clash = CLASHES[(e as { constraint?: string }).constraint ?? ''];
    throw clash ? new Bad(clash) : e;
  }
}

const log = (tx: Queryable, person: Person | null, record: RecordName, id: number, old: Values | null, now: Values, reason: string | null) => tx.query(
  'INSERT INTO change (record, record_id, old_values, new_values, reason, person_id) VALUES ($1, $2, $3, $4, $5, $6)', [record, id, old, now, reason, person?.id ?? null]);
/** Takes away everything a record's history says, and leaves one line that it was erased. */
export async function eraseHistory(tx: Queryable, person: Person, record: RecordName, id: number, reason: string) {
  await tx.query('DELETE FROM change WHERE record = $1 AND record_id = $2', [record, id]);
  await log(tx, person, record, id, { erased: false }, { erased: true }, reason);
}

/** Adds a record, or changes one when `id` is given. The keys of `values` are column names set by our own code. */
async function write(tx: Queryable, person: Person | null, { record, id, values, reason = null }: Change) {
  await refuseEarly(tx, record, values);
  const columns = Object.keys(values), names = columns.map(c => `"${c}"`), marks = columns.map((_, i) => `$${i + 1}`);

  if (id === undefined) {
    const made = (await tx.query<{ id: number }>(`INSERT INTO ${record} (${names}) VALUES (${marks}) RETURNING id`, Object.values(values))).rows[0]!;
    await log(tx, person, record, made.id, null, values, reason);
    return { id: made.id, old: null, changed: columns };
  }
  const old = (await tx.query<Values>(`SELECT * FROM ${record} WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!old) throw new Bad('That record was not found.');
  const changed = columns.filter(c => old[c] !== values[c]);
  if (changed.length) {
    const pick = (from: Values): Values => Object.fromEntries(changed.map(c => [c, from[c]!]));
    await tx.query(`UPDATE ${record} SET ${changed.map((c, i) => `"${c}" = $${i + 2}`)} WHERE id = $1`, [id, ...changed.map(c => values[c])]);
    await log(tx, person, record, id, pick(old), pick(values), reason);
  }
  return { id, old, changed };
}

/** The number of each record's latest change. A form sends back the one it was opened with, so saving an old form cannot undo what was entered since. */
export async function latestChanges(q: Queryable, records: RecordName[]) {
  const rows = (await q.query<{ record: RecordName; record_id: number; latest: number }>(
    'SELECT record, record_id, max(id) AS latest FROM change WHERE record = ANY($1) GROUP BY record, record_id', [records])).rows;
  const found = new Map(rows.map(r => [`${r.record} ${r.record_id}`, r.latest]));
  return (record: RecordName, id: number | null) => found.get(`${record} ${id}`) ?? 0;
}
export function refuseOldForm(sent: unknown, version: number) {
  if (sent !== undefined && sent !== version) throw new Bad('This has changed. Reload the page and try again.');
}

/** Every change to one record, newest first. */
export const history = async (db: Db, record: RecordName, id: number) => (await db.query(
  `SELECT c.old_values, c.new_values, c.reason, c.at, coalesce(p.username, 'Fast Fleet') AS person
   FROM change c LEFT JOIN person p ON p.id = c.person_id WHERE c.record = $1 AND c.record_id = $2 ORDER BY c.id DESC`, [record, id])).rows;
