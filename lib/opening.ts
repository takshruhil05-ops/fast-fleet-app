// Starting figures: when the records begin, and what the business and its drivers stood at that day. Each truck's own are in `fuel.ts`.
import { Bad } from './bad.ts';
import type { Db, Queryable } from './db.ts';
import { fillFirstMonth } from './drivers.ts';
import { updateTolls } from './fastag.ts';
import { loadOldMoney } from './old-money.ts';
import type { Person } from './people.ts';
import { readDay, readMoney, readReason, today, type Input } from './read.ts';
import { history, latestChanges, refuseOldForm, transact } from './records.ts';
import { sayDay } from './fuel-rules.ts';
import { firstFullMonth, refuseEarlyTrips, refuseLateStart, startDay, startOf } from './start-date.ts';

type Opening = { id: number; starts_on: string; fastag_balance: number | null; /** The month the owner compared. It counts only while it is still the first full one. */ matched_month: string | null };
export const loadOpening = async (q: Queryable) => (await q.query<Opening>('SELECT * FROM opening')).rows[0] ?? null;

export const saveOpening = (db: Db, person: Person, input: Input) => transact(db, person, input, async (tx, save) => {
  const old = await loadOpening(tx), starts_on = readDay(input.startsOn, 'the records begin', { future: true });
  if (old) refuseOldForm(input.version, (await latestChanges(tx, ['opening']))('opening', old.id));
  if (!starts_on) throw new Bad('Choose the start date.');
  if (!starts_on.endsWith('-01')) throw new Bad('Choose the 1st of a month.');
  if (starts_on !== old?.starts_on) await refuseLateStart(tx, starts_on);
  const saved = await save({ record: 'opening', id: old?.id, values: { starts_on, fastag_balance: readMoney(input.fastagBalance, 'the FASTag balance') }, reason: readReason(input) });
  await refuseEarlyTrips(tx);
  if (starts_on !== old?.starts_on) for (const { id } of (await tx.query<{ id: number }>('SELECT id FROM truck ORDER BY id')).rows) await updateTolls(tx, save, id, 'the start date was changed');
  return saved;
});

function fullMonth(opening: Opening) {
  const month = firstFullMonth(opening.starts_on);
  return { ...month, over: today() > month.to, matched: opening.matched_month === month.from };
}
/** Until the owner says so here, profit is marked as still being checked. */
export const isMatched = async (q: Queryable) => { const opening = await loadOpening(q); return Boolean(opening && fullMonth(opening).matched); };
export const saveMatched = (db: Db, person: Person, input: Input) => transact(db, person, input, async (tx, save) => {
  const opening = await loadOpening(tx);
  if (!opening) throw new Bad('Choose the start date first.');
  refuseOldForm(input.version, (await latestChanges(tx, ['opening']))('opening', opening.id));
  const { from, to, over } = fullMonth(opening);
  if (input.matched === true && !over) throw new Bad(`The month ends on ${sayDay(to)}. Compare it after that.`);
  return save({ record: 'opening', id: opening.id, values: { matched_month: input.matched === true ? from : null } });
});

/** What a driver was owed, or held of the owner's money, as a day began. */
export const saveDriverOpening = (db: Db, person: Person, driver_id: number, input: Input) => transact(db, person, input, async (tx, save) => {
  const start = await startDay(tx), old = (await tx.query<{ id: number }>('SELECT id FROM driver_opening WHERE driver_id = $1', [driver_id])).rows[0];
  if (!start) throw new Bad('Choose the start date first.');
  if (old) refuseOldForm(input.version, (await latestChanges(tx, ['driver_opening']))('driver_opening', old.id));
  const amount = readMoney(input.amount, 'the balance');
  if (amount === null) throw new Bad('Enter the balance. Use 0 if nothing was owed.');
  if (amount && input.side !== 'owed' && input.side !== 'holds') throw new Bad('Choose who owes the money.');
  const saved = await save({ record: 'driver_opening', id: old?.id, values: { driver_id, owed: input.side === 'holds' ? 0 - amount : amount, as_of: readDay(input.asOf, 'of the balance') ?? start }, reason: readReason(input) });
  if (!old) await fillFirstMonth(tx, save, driver_id);
  return saved;
});
export const openingHistory = async (db: Db, record: 'opening' | 'driver_opening', driverId?: number) => {
  const row = (await db.query<{ id: number }>(`SELECT id FROM ${record} ${driverId ? 'WHERE driver_id = $1' : ''}`, driverId ? [driverId] : [])).rows[0];
  return row ? history(db, record, row.id) : [];
};

export async function openingPage(db: Db) {
  const opening = await loadOpening(db), latest = await latestChanges(db, ['opening', 'driver_opening']), start = opening?.starts_on ?? null;
  const drivers = (await db.query<{ id: number; name: string; truck_id: number | null; entered: boolean; opening_id: number | null; owed: number | null; as_of: string | null }>(
    'SELECT d.id, d.name, d.truck_id, o.id AS opening_id, o.owed, o.as_of, coalesce(o.as_of >= $1::date, false) AS entered FROM driver d LEFT JOIN driver_opening o ON o.driver_id = d.id ORDER BY d.truck_id NULLS LAST, d.id', [start])).rows;
  return {
    starts_on: start, fastag_balance: opening?.fastag_balance ?? null, version: opening ? latest('opening', opening.id) : 0,
    full_month: opening && fullMonth(opening),
    old: await loadOldMoney(db),
    drivers: drivers.map(({ opening_id, ...d }) => ({ ...d, version: latest('driver_opening', opening_id) })),
    trucks: (await db.query('SELECT k.id, k.name, k.fuel, s.at, s.odometer_km, s.quantity_milli, coalesce(s.at >= $1::timestamptz, false) AS entered FROM truck k LEFT JOIN fuel_start s ON s.truck_id = k.id ORDER BY k.id', [start && startOf(start)])).rows
  };
}
