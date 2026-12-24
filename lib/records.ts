// The one place that changes a saved record. It writes the change history in the same step, so neither happens without the other.
import { Bad } from './bad.ts';
import type { Db } from './db.ts';
import type { Person } from './people.ts';

/** Table names. They go straight into SQL, so they never come from what a person typed. */
export type RecordName = 'truck' | 'driver';
type Value = string | number | boolean | null;
export type Values = Record<string, Value>;

const CLASHES: Record<string, string> = {
  truck_name: 'Another truck already has this name.',
  truck_registration: 'Another truck already has this number.',
  driver_truck: 'That truck already has a driver. Change that driver\'s truck first.',
  driver_truck_exists: 'That truck was not found.'
};

/** Adds a record, or changes one when `id` is given. The keys of `values` are column names set by our own code. */
export async function save(db: Db, { record, id, values, reason = null, person }: { record: RecordName; id?: number; values: Values; reason?: string | null; person: Person }) {
  const columns = Object.keys(values), marks = columns.map((_, i) => `$${i + 1}`);
  try {
    return await db.transaction(async tx => {
      const log = (recordId: number, old: Values | null, now: Values) => tx.query(
        'INSERT INTO change (record, record_id, old_values, new_values, reason, person_id) VALUES ($1, $2, $3, $4, $5, $6)',
        [record, recordId, old, now, reason, person.id]);

      if (id === undefined) {
        const made = (await tx.query<{ id: number }>(`INSERT INTO ${record} (${columns}) VALUES (${marks}) RETURNING id`, Object.values(values))).rows[0]!;
        await log(made.id, null, values);
        return { id: made.id };
      }
      const old = (await tx.query<Values>(`SELECT ${columns} FROM ${record} WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!old) throw new Bad('That record was not found.');
      const changed = columns.filter(c => old[c] !== values[c]);
      if (changed.length) {
        const pick = (from: Values): Values => Object.fromEntries(changed.map(c => [c, from[c]!]));
        await tx.query(`UPDATE ${record} SET ${changed.map((c, i) => `${c} = $${i + 2}`)} WHERE id = $1`, [id, ...changed.map(c => values[c])]);
        await log(id, pick(old), pick(values));
      }
      return { id };
    });
  } catch (e) {
    const clash = CLASHES[(e as { constraint?: string }).constraint ?? ''];
    throw clash ? new Bad(clash) : e;
  }
}

/** Every change to one record, newest first. */
export const history = async (db: Db, record: RecordName, id: number) => (await db.query(
  `SELECT c.old_values, c.new_values, c.reason, c.at, p.username AS person
   FROM change c JOIN person p ON p.id = c.person_id WHERE c.record = $1 AND c.record_id = $2 ORDER BY c.id DESC`, [record, id])).rows;
