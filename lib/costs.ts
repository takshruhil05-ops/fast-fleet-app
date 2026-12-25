// Monthly and yearly costs, such as insurance and loans: checks what was typed, then saves it.
import { Ask, Bad } from './bad.ts';
import { KINDS, perMonth, type Cost, type Kind } from './cost-rules.js';
import type { Db, Queryable } from './db.ts';
import type { Person } from './people.ts';
import { needMoney, readDay, readId, readMoney, readReason, rupees, text, type Input } from './read.ts';
import { latestChanges, refuseOldForm, transact } from './records.ts';

/** `truck_id` is empty when all trucks share the cost. */
type CostRow = Cost & { id: number; truck_id: number | null; kind: Kind; what: string | null };

/** Every cost with its name and what it comes to in a month. One that was taken out has amount 0. */
export async function loadCosts(q: Queryable) {
  const latest = await latestChanges(q, ['monthly_cost']);
  return (await q.query<CostRow>('SELECT * FROM monthly_cost ORDER BY truck_id NULLS LAST, id')).rows
    .map(c => ({ ...c, name: c.what ?? KINDS[c.kind], per_month: perMonth(c), version: latest('monthly_cost', c.id) }));
}

export const saveCost = (db: Db, person: Person, input: Input, id?: number) => transact(db, person, async (tx, save) => {
  const saved = await loadCosts(tx), old = saved.find(c => c.id === id);
  if (id !== undefined && !old) throw new Bad('That cost was not found.');
  if (old) refuseOldForm(input.version, old.version);
  const truck_id = input.belongs === 'all' ? null : readId(input.belongs, 'That truck was not found.');
  if (!truck_id && input.belongs !== 'all') throw new Bad('Choose the truck, or all trucks.');
  const kind = (Object.keys(KINDS) as Kind[]).find(k => k === input.kind), what = kind === 'other' ? text(input.what).slice(0, 100) : null;
  if (!kind) throw new Bad('Choose what it is.');
  if (what === '') throw new Bad('Enter what it is for.');
  // Lowering a saved cost to zero is how a wrong one is taken out until records can be deleted.
  const typed = old ? readMoney(input.amount, 'the amount') : needMoney(input.amount, 'the amount');
  if (typed === null) throw new Bad('Enter the amount. Use 0 to take this cost out.');
  const every = kind === 'refund' ? 'period' : (['month', 'period'] as const).find(e => e === input.every);
  if (!every) throw new Bad('Choose every month, or a period.');
  const starts_on = readDay(input.startsOn, 'it starts', { future: true }), ends_on = readDay(input.endsOn, 'it ends', { future: true });
  if (!starts_on) throw new Bad('Enter the date it starts.');
  if (every === 'period' && !ends_on) throw new Bad('Enter the date it ends.');
  if (ends_on && ends_on < starts_on) throw new Bad('It cannot end before it starts.');
  const values = { truck_id, kind, what, every, amount: kind === 'refund' && typed ? -typed : typed, starts_on, ends_on };

  const unchanged = old && old.truck_id === truck_id && old.kind === kind && old.amount === values.amount;
  const same = !unchanged && typed && input.notSame !== true && saved.find(c => c.id !== id && c.truck_id === truck_id && c.kind === kind && c.what === what && c.amount === values.amount
    && (!c.ends_on || starts_on <= c.ends_on) && (!ends_on || c.starts_on <= ends_on));
  if (same) throw new Ask(`${same.name} of ${rupees(typed)} is already saved for these dates. Is this the same one?`, 'notSame', ['Yes, do not add', 'No, add it']);
  return save({ record: 'monthly_cost', id, values, reason: readReason(input) });
});
