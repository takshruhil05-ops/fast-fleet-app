// Deleted records: takes a record out with everything that belongs to it, and puts it back as it was.
import { Ask, Bad } from './bad.ts';
import { KINDS, type Kind } from './cost-rules.js';
import type { Db, Queryable } from './db.ts';
import { leftToPay } from './expense-rules.js';
import { dropTripNotes, noteTrips } from './expenses.ts';
import { loadOldMoney } from './old-money.ts';
import { reclaimTolls, releaseTolls, updateTolls, type Answer } from './fastag.ts';
import { sayDay } from './fuel-rules.ts';
import { updateFuel } from './fuel.ts';
import { cutIdle, giveBackIdle, refuseIdle } from './idle.ts';
import type { Person } from './people.ts';
import { readReason, rupees, text, type Input } from './read.ts';
import { eraseHistory, transact, type RecordName, type Row, type Save } from './records.ts';
import { refuseOverlap, updateCosts } from './trips.ts';

const NAMES = {
  trip: 'Trip', freight_receipt: 'Freight received', trip_line: 'Extra or deduction', expense: 'Expense', payment: 'Payment', refill: 'Refill', driver_money: 'Money to driver', monthly_cost: 'Monthly cost', idle_period: 'Idle time', old_money: 'Old freight or bill', old_payment: 'Payment of old money'
} satisfies Partial<Record<RecordName, string>>;
export type Deletable = keyof typeof NAMES;
type Part = { record: Deletable; row: Row };
/** `parts` go back in this order. `answers` are the tolls a person had put on a deleted trip. */
type Contents = { parts: Part[]; answers: Answer[] };
type Item = { id: number; record: Deletable; record_id: number; title: string; contents: Contents | null };

const find = async (q: Queryable, table: Deletable, where: string, id: unknown) =>
  (await q.query<{ row: Row }>(`SELECT to_jsonb(x) AS row FROM ${table} x WHERE ${where} ORDER BY id`, [id])).rows.map(({ row }): Part => ({ record: table, row }));

/** The record itself, and then everything that means nothing without it. */
async function withParts(q: Queryable, record: Deletable, id: number) {
  const parts = await find(q, record, 'id = $1', id);
  if (!parts.length) throw new Bad('That record was not found.');
  if (record === 'trip') for (const [table, where] of [['trip_line', 'trip_id = $1'], ['freight_receipt', 'trip_id = $1'], ['expense', "trip_id = $1 AND counts_in = 'trip'"]] as const) parts.push(...await find(q, table, where, id));
  parts.push(...await find(q, 'payment', 'expense_id = ANY($1)', parts.filter(p => p.record === 'expense').map(p => p.row.id)));
  if (record === 'old_money') parts.push(...await find(q, 'old_payment', 'old_money_id = $1', id));
  return parts;
}

/** How a deleted record is shown in the list. */
async function describe(q: Queryable, { record, row }: Part): Promise<{ title: string; about: string | null; amount: number | null }> {
  const one = async (sql: string, id: unknown) => (await q.query<{ name: string }>(sql, [id])).rows[0]?.name ?? null;
  const route = (id: unknown) => one("SELECT from_place || ' to ' || to_place AS name FROM trip WHERE id = $1", id), truck = (id: unknown) => one('SELECT name FROM truck WHERE id = $1', id);
  const day = (value: unknown) => value ? sayDay(value as string) : null, join = (...words: (string | null)[]) => words.filter(Boolean).join(', '), amount = row.amount as number;
  switch (record) {
    case 'trip': return { title: `${row.from_place} to ${row.to_place}`, about: join(await truck(row.truck_id), day(row.started_at)), amount: row.freight as number };
    case 'freight_receipt': return { title: NAMES[record], about: join(await route(row.trip_id), day(row.received_on)), amount };
    case 'trip_line': return { title: `${row.kind === 'extra' ? 'Extra' : 'Deduction'}: ${row.reason}`, about: await route(row.trip_id), amount };
    case 'expense': return { title: String(row.what), about: join(row.counts_in === 'trip' ? await route(row.trip_id) : row.counts_in === 'truck' ? await truck(row.truck_id) : null, day(row.spent_on)), amount };
    case 'payment': return { title: `Payment for ${await one('SELECT what AS name FROM expense WHERE id = $1', row.expense_id)}`, about: day(row.paid_on), amount };
    case 'refill': return { title: NAMES[record], about: join(await truck(row.truck_id), day(row.filled_at)), amount: row.paid_amount as number };
    case 'driver_money': return { title: NAMES[record], about: join(await one('SELECT name FROM driver WHERE id = $1', row.driver_id), day(row.sent_on)), amount };
    case 'monthly_cost': return { title: String(row.what ?? KINDS[row.kind as Kind]), about: join(row.truck_id ? await truck(row.truck_id) : 'All trucks', `from ${day(row.starts_on)}`), amount };
    case 'old_money': return { title: `Old ${row.kind}: ${row.what ?? row.source}`, about: null, amount };
    case 'old_payment': return { title: `Payment for ${await one('SELECT coalesce(what, source) AS name FROM old_money WHERE id = $1', row.old_money_id)}`, about: day(row.paid_on), amount };
    case 'idle_period': return { title: NAMES[record], about: join(await truck(row.truck_id), day(row.started_at)), amount: null };
  }
}

/** Works out again what rests on a record that was deleted or restored. Profit and balances follow by themselves. */
async function follow(tx: Queryable, save: Save, { record, row }: Part, done: 'deleted' | 'restored') {
  const truckId = row.truck_id as number;
  if (record === 'trip') await updateCosts(tx, save, truckId, `${row.from_place} to ${row.to_place} was ${done}`);
  if (record === 'refill') await updateFuel(tx, save, truckId, `the refill on ${sayDay(row.filled_at as string)} was ${done}`);
  if (record === 'idle_period') await updateTolls(tx, save, truckId, `idle time was ${done}`);
  if (record === 'expense' && row.counts_in === 'truck') await noteTrips(tx, save, truckId);
}

export const deleteRecord = (db: Db, person: Person, record: Deletable, id: number, input: Input) => transact(db, person, input, async (tx, save, { remove }) => {
  const reason = readReason(input), parts = await withParts(tx, record, id), main = parts[0]!, shown = await describe(tx, main);
  const answers = record === 'trip' ? await releaseTolls(tx, save, id) : [];
  if (record === 'trip') await dropTripNotes(tx, save, id);
  for (const { record, row } of parts.toReversed()) await remove(record, row.id, reason);
  const contents: Contents = { parts, answers };
  await tx.query('INSERT INTO deleted_record (record, record_id, title, about, amount, contents, reason, person_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
    [record, id, shown.title, shown.about, shown.amount, contents, reason, person.id]);
  if (record === 'trip') await giveBackIdle(tx, save, main.row.truck_id as number, iso(main.row.started_at)!, iso(main.row.ended_at));
  await follow(tx, save, main, 'deleted');
  return { id };
});

async function findItem(tx: Queryable, id: number) {
  const item = (await tx.query<Item>('SELECT id, record, record_id, title, contents FROM deleted_record WHERE id = $1 FOR UPDATE', [id])).rows[0];
  if (!item) throw new Bad('That deleted record was not found.');
  if (!item.contents) throw new Bad('This was erased and cannot be restored.');
  return { ...item, contents: item.contents };
}

/** A time in a saved row, in the form that times are compared in. */
const iso = (value: unknown) => value ? new Date(value as string).toISOString() : null;

/** Refuses a record that no longer fits what was entered since it was deleted. */
async function refuseMisfit(tx: Queryable, { record, row }: Part) {
  for (const [parent, id] of [['trip', record === 'expense' && row.counts_in !== 'trip' ? null : row.trip_id], ['expense', row.expense_id], ['old_money', row.old_money_id]] as const) {
    if (!id || (await tx.query(`SELECT 1 FROM ${parent} WHERE id = $1`, [id])).rows.length) continue;
    const item = (await tx.query<{ title: string }>('SELECT title FROM deleted_record WHERE record = $1 AND record_id = $2 AND contents IS NOT NULL', [parent, id])).rows[0];
    throw new Bad(item ? `First restore ${item.title}, which this belongs to.` : 'What this belonged to is gone, so it cannot be restored.');
  }
  if (record === 'trip') await refuseOverlap(tx, row.truck_id as number, iso(row.started_at)!, iso(row.ended_at));
  if (record === 'idle_period') await refuseIdle(tx, row.truck_id as number, iso(row.started_at)!, iso(row.ended_at));
  if (record === 'old_payment') {
    const { left } = (await loadOldMoney(tx)).find(m => m.id === row.old_money_id)!;
    if ((row.amount as number) > left) throw new Bad(left ? `Only ${rupees(left)} is left. The rest is settled already.` : 'This is settled already.');
  }
  if (record === 'payment') {
    const bill = (await tx.query<{ amount: number }>('SELECT amount FROM expense WHERE id = $1', [row.expense_id])).rows[0]!;
    const left = leftToPay(bill.amount, (await tx.query<{ amount: number }>('SELECT amount FROM payment WHERE expense_id = $1', [row.expense_id])).rows);
    if ((row.amount as number) > left) throw new Bad(left ? `Only ${rupees(left)} is left on this bill. The rest is paid already.` : 'This bill is paid already.');
  }
}

export const restoreRecord = (db: Db, person: Person, itemId: number, input: Input) => transact(db, person, input, async (tx, save, { putBack }) => {
  const { id, contents: { parts, answers } } = await findItem(tx, itemId), main = parts[0]!, { record, row } = main;
  await refuseMisfit(tx, main);
  // Only a note of where the truck was, and that trip may be gone. `follow` notes the right one.
  if (record === 'expense' && row.counts_in === 'truck' && !(await tx.query('SELECT 1 FROM trip WHERE id = $1', [row.trip_id])).rows.length) row.trip_id = null;
  for (const part of parts) await putBack(part.record, part.row, readReason(input));
  await tx.query('DELETE FROM deleted_record WHERE id = $1', [id]);
  if (record === 'trip') {
    await cutIdle(tx, save, row.truck_id as number, iso(row.started_at)!, iso(row.ended_at));
    await reclaimTolls(tx, save, row.id, answers);
  }
  await follow(tx, save, main, 'restored');
  return { id: row.id };
});

/** Takes a deleted record away for good, with its change history. A short note stays: what kind it was, when, who and why. */
export const eraseRecord = (db: Db, person: Person, itemId: number, input: Input, allowed: boolean) => transact(db, person, input, async tx => {
  if (!allowed) throw new Bad('Erasing for good is switched off.');
  const { id, record, contents } = await findItem(tx, itemId), reason = text(input.reason).slice(0, 300);
  if (!reason) throw new Bad('Enter the reason for erasing this.');
  if (input.sure !== true) throw new Ask('This cannot be undone. Erase it?', 'sure', ['No, keep it', 'Yes, erase it']);
  for (const part of contents.parts) await eraseHistory(tx, person, part.record, part.row.id, reason);
  await tx.query('UPDATE deleted_record SET title = $2, about = NULL, amount = NULL, contents = NULL, reason = NULL, erase_reason = $3, erased_at = now(), erased_by = $4 WHERE id = $1', [id, NAMES[record], reason, person.id]);
  return { id };
});

export const binPage = async (db: Db, canErase: boolean) => ({
  can_erase: canErase,
  items: (await db.query(`SELECT b.id, b.record, b.title, b.about, b.amount, b.reason, b.deleted_at, b.erased_at, b.erase_reason, p.username AS person, coalesce(jsonb_array_length(b.contents->'parts'), 1) - 1 AS more
    FROM deleted_record b LEFT JOIN person p ON p.id = b.person_id ORDER BY b.id DESC`)).rows
});
