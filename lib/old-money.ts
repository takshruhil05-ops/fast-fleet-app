// Freight and bills from before the records began that were still unpaid, and the money that has moved for them since. It is cash only: never profit, and never a cost.
import { Ask, Bad } from './bad.ts';
import type { Db, Queryable } from './db.ts';
import { leftToPay, sum } from './expense-rules.js';
import type { Person } from './people.ts';
import { needMoney, readMoney, readDay, readId, readReason, rupees, text, today, type Input } from './read.ts';
import { latestChanges, refuseOldForm, transact } from './records.ts';
import { startDay } from './start-date.ts';
import { SOURCES } from './trip-money.js';

type OldMoney = { id: number; kind: 'freight' | 'bill'; what: string | null; source: string | null; amount: number; due_on: string | null; written_off: number; write_off_reason: string | null };
type OldPayment = { id: number; old_money_id: number; amount: number; driver_id: number | null; paid_on: string };

/** Every old load and bill with its payments and what is left, the earliest due first. */
export async function loadOldMoney(q: Queryable) {
  const rows = (await q.query<OldMoney>('SELECT * FROM old_money ORDER BY due_on NULLS LAST, id')).rows, latest = await latestChanges(q, ['old_money', 'old_payment']);
  const payments = Map.groupBy((await q.query<OldPayment>('SELECT * FROM old_payment ORDER BY paid_on, id')).rows, p => p.old_money_id);
  return rows.map(m => {
    const paid = payments.get(m.id) ?? [];
    return { ...m, name: m.what ?? m.source!, payments: paid.map(p => ({ ...p, version: latest('old_payment', p.id) })), left: leftToPay(m.amount - m.written_off, paid), version: latest('old_money', m.id) };
  });
}
async function oneOf(q: Queryable, id: number | null) {
  await q.query('SELECT 1 FROM old_money WHERE id = $1 FOR UPDATE', [id]); // so two payments at once cannot both take what is left
  const found = (await loadOldMoney(q)).find(m => m.id === id);
  if (!found) throw new Bad('That was not found.');
  return found;
}

export const saveOldMoney = (db: Db, person: Person, input: Input, id?: number) => transact(db, person, input, async (tx, save) => {
  if (!await startDay(tx)) throw new Bad('Choose the start date first.');
  const old = id === undefined ? null : await oneOf(tx, id), kind = old?.kind ?? (['freight', 'bill'] as const).find(k => k === input.kind);
  if (old) refuseOldForm(input.version, old.version);
  if (!kind) throw new Bad('Choose freight or a bill.');
  const source = kind === 'freight' ? SOURCES.find(s => s === input.source) ?? null : null, what = text(input.what).slice(0, 200) || null;
  if (kind === 'freight' && !source) throw new Bad('Choose FR8, Raaho or Transporter.');
  if (kind === 'bill' && !what) throw new Bad('Enter what the bill is for.');
  // Money that was written off may still come, so the write-off can be lowered.
  const written_off = old?.written_off && input.writtenOff !== undefined ? readMoney(input.writtenOff, 'the amount that will never come') ?? 0 : old?.written_off ?? 0;
  if (old && written_off > old.written_off) throw new Bad(`It cannot be more than ${rupees(old.written_off)}.`);
  const amount = needMoney(input.amount, 'the unpaid amount'), settled = old ? sum(old.payments) + written_off : 0;
  if (amount < settled) throw new Bad(`${rupees(settled)} ${kind === 'freight' ? 'has already come or was written off' : 'is already paid'}. Correct that first.`);
  return save({ record: 'old_money', id, values: { kind, what, source, amount, due_on: readDay(input.dueOn, 'the money is due', { future: true }), written_off, write_off_reason: written_off ? old!.write_off_reason : null }, reason: readReason(input) });
});

/** What is left of an old load will never come. No profit changes. */
export const writeOffOld = (db: Db, person: Person, id: number, input: Input) => transact(db, person, input, async (tx, save) => {
  const load = await oneOf(tx, id), why = text(input.why).slice(0, 300);
  if (load.kind !== 'freight' || load.left <= 0) throw new Bad('Nothing is left to write off.');
  if (!why) throw new Bad('Enter the reason this money will never come.');
  return save({ record: 'old_money', id, values: { written_off: load.written_off + load.left, write_off_reason: why } });
});

/** Money received for old freight, or paid on an old bill, through the bank or a driver. */
export const saveOldPayment = (db: Db, person: Person, input: Input, id?: number) => transact(db, person, input, async (tx, save) => {
  const saved = id === undefined ? undefined : (await tx.query<OldPayment>('SELECT * FROM old_payment WHERE id = $1', [id])).rows[0];
  if (id !== undefined && !saved) throw new Bad('That payment was not found.');
  const about = await oneOf(tx, saved?.old_money_id ?? readId(input.oldMoneyId, 'That was not found.')), old = about.payments.find(p => p.id === id);
  if (old) refuseOldForm(input.version, old.version);
  const amount = needMoney(input.amount, 'the amount'), left = about.left + (old?.amount ?? 0);
  if (amount > left) throw new Bad(left ? `Only ${rupees(left)} is left.` : 'Nothing is left.');
  if (input.by !== 'bank' && input.by !== 'driver') throw new Bad('Choose the bank or the driver.');
  const driver_id = input.by === 'driver' ? readId(input.driverId, 'That driver was not found.') : null, paid_on = readDay(input.paidOn, 'of the payment') ?? old?.paid_on ?? today();
  if (input.by === 'driver' && !driver_id) throw new Bad('Choose which driver.');
  if (input.notSame !== true && about.payments.some(p => p.id !== id && p.amount === amount && p.paid_on === paid_on)) throw new Ask(`${rupees(amount)} on this date is already saved. Is this the same one?`, 'notSame', ['Yes, do not add', 'No, add it']);
  return save({ record: 'old_payment', id, values: { old_money_id: about.id, amount, driver_id, paid_on }, reason: readReason(input) });
});
