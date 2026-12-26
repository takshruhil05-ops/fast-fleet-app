// Monthly and yearly costs, such as insurance and loans: checks what was typed, then saves it.
import { Ask, Bad } from './bad.ts';
import { KINDS, perMonth, type Cost, type Kind } from './cost-rules.js';
import type { Db, Queryable } from './db.ts';
import type { Person } from './people.ts';
import { needMoney, readDay, readId, readReason, rupees, text, type Input } from './read.ts';
import { latestChanges, refuseOldForm, transact, type Save } from './records.ts';

/** `truck_id` is empty when all trucks share the cost. */
type CostRow = Cost & { id: number; truck_id: number | null; kind: Kind; what: string | null; paid_on: string | null };

/** Every cost with its name and what it comes to in a month. */
export async function loadCosts(q: Queryable) {
  const latest = await latestChanges(q, ['monthly_cost']);
  return (await q.query<CostRow>('SELECT * FROM monthly_cost ORDER BY truck_id NULLS LAST, id')).rows
    .map(c => ({ ...c, name: c.what ?? KINDS[c.kind], per_month: perMonth(c), version: latest('monthly_cost', c.id) }));
}

type CostValues = Omit<CostRow, 'id'>;
/** A cost typed in by hand does not say which permit or certificate it is for, so it may be any of them. */
const sameName = (a: string | null, b: string | null) => a === null || b === null || a.toLowerCase() === b.toLowerCase();
/** A saved cost of the same kind and amount whose dates overlap. `id` is the cost being changed, if any. */
const findSame = (saved: Awaited<ReturnType<typeof loadCosts>>, { truck_id, kind, what, amount, starts_on, ends_on }: CostValues, id?: number) => saved.find(c => c.id !== id && c.truck_id === truck_id && c.kind === kind && sameName(c.what, what) && c.amount === amount
  && (!c.ends_on || starts_on <= c.ends_on) && (!ends_on || c.starts_on <= ends_on));
const sayingSame = (same: { name: string; amount: number }) => `${same.name} of ${rupees(Math.abs(same.amount))} is already saved for these dates. Is this the same one?`;

/** Adds the cost of a renewed paper. When the same one is saved already, the first answer renews without adding it again. */
export async function addRenewalCost(tx: Queryable, save: Save, input: Input, values: CostValues) {
  const same = input.sameCost !== true && input.notSame !== true && findSame(await loadCosts(tx), values);
  if (same) throw new Ask(sayingSame(same), 'notSame', ['Yes, do not add', 'No, add it'], 'sameCost');
  if (input.sameCost !== true) await save({ record: 'monthly_cost', values, reason: 'Paper renewed' });
}

export const saveCost = (db: Db, person: Person, input: Input, id?: number) => transact(db, person, input, async (tx, save) => {
  const saved = await loadCosts(tx), old = saved.find(c => c.id === id);
  if (id !== undefined && !old) throw new Bad('That cost was not found.');
  if (old) refuseOldForm(input.version, old.version);
  const truck_id = input.belongs === 'all' ? null : readId(input.belongs, 'That truck was not found.');
  if (!truck_id && input.belongs !== 'all') throw new Bad('Choose the truck, or all trucks.');
  const kind = (Object.keys(KINDS) as Kind[]).find(k => k === input.kind), what = kind === 'other' ? text(input.what).slice(0, 100) : old && old.kind === kind ? old.what : null; // a renewal's cost keeps the name of its paper
  if (!kind) throw new Bad('Choose what it is.');
  if (what === '') throw new Bad('Enter what it is for.');
  const typed = needMoney(input.amount, 'the amount');
  const every = kind === 'refund' ? 'period' : (['month', 'period'] as const).find(e => e === input.every);
  if (!every) throw new Bad('Choose every month, or a period.');
  const starts_on = readDay(input.startsOn, 'it starts', { future: true }), ends_on = readDay(input.endsOn, 'it ends', { future: true });
  if (!starts_on) throw new Bad('Enter the date it starts.');
  if (every === 'period' && !ends_on) throw new Bad('Enter the date it ends.');
  if (ends_on && ends_on < starts_on) throw new Bad('It cannot end before it starts.');
  const paid = input.paidOn === undefined ? old?.paid_on ?? null : readDay(input.paidOn, 'it is paid', { future: true }), paid_on = paid === starts_on ? null : paid;
  const values: CostValues = { truck_id, kind, what, every, amount: kind === 'refund' ? -typed : typed, starts_on, ends_on, paid_on };

  const unchanged = old && old.truck_id === truck_id && old.kind === kind && old.amount === values.amount;
  const same = !unchanged && input.notSame !== true && findSame(saved, values, id);
  if (same) throw new Ask(sayingSame(same), 'notSame', ['Yes, do not add', 'No, add it']);
  return save({ record: 'monthly_cost', id, values, reason: readReason(input) });
});
