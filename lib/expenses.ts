// Trip, truck and other expenses, and the payments made for them: checks what was typed, then saves it.
import { Ask, Bad } from './bad.ts';
import { costBetween, firstDayOf } from './cost-rules.js';
import { loadCosts } from './costs.ts';
import type { Db, Queryable } from './db.ts';
import { driverBalances, salariesBetween } from './drivers.ts';
import { dayInIndia, leftToPay, leftWithout, sum, tripOn } from './expense-rules.js';
import { loadLimits } from './limits.ts';
import { loadOldMoney } from './old-money.ts';
import type { Person } from './people.ts';
import { needMoney, readDay, readId, readMoney, readReason, rupees, text, today, type Input } from './read.ts';
import { latestChanges, refuseOldForm, transact, type Save } from './records.ts';
import { reviewItem } from './review-items.ts';
import { startDay } from './start-date.ts';

const PAID_BY = ['business', 'driver', 'unknown'] as const, GROUPS = ['trip', 'truck', 'other'] as const;
export type PaidBy = typeof PAID_BY[number];
const NO_TRIP = 'That trip was not found.', NO_TRUCK = 'That truck was not found.', NO_DRIVER = 'That driver was not found.';

type ExpenseRow = {
  id: number; what: string; counts_in: typeof GROUPS[number]; trip_id: number | null; truck_id: number | null; amount: number; spent_on: string;
  /** The total of a driver's diary for the trip, rather than one cost. */
  diary: boolean;
};
type Payment = { id: number; expense_id: number; amount: number; paid_by: PaidBy; driver_id: number | null; paid_on: string };
export type Trip = { id: number; truck_id: number; driver_id: number | null; from_place: string; to_place: string; started_at: string; ended_at: string | null };

/** Expenses with their payments and what is left to pay, newest first. Only one when `id` is given. */
export async function loadExpenses(q: Queryable, id: number | null = null) {
  const rows = (await q.query<ExpenseRow>(
    `SELECT e.*, coalesce(e.truck_id, t.truck_id) AS truck_id FROM expense e LEFT JOIN trip t ON t.id = e.trip_id
     WHERE $1::int IS NULL OR e.id = $1 ORDER BY e.spent_on DESC, e.id DESC`, [id])).rows;
  const payments = Map.groupBy((await q.query<Payment>('SELECT * FROM payment WHERE $1::int IS NULL OR expense_id = $1 ORDER BY id', [id])).rows, p => p.expense_id);
  const latest = await latestChanges(q, ['expense', 'payment']);
  return rows.map(e => {
    const paid = payments.get(e.id) ?? [];
    return { ...e, payments: paid, left: leftToPay(e.amount, paid), version: Math.max(latest('expense', e.id), ...paid.map(p => latest('payment', p.id))) };
  });
}
async function oneExpense(q: Queryable, id: number) {
  await q.query('SELECT 1 FROM expense WHERE id = $1 FOR UPDATE', [id]); // so two payments at once cannot both take what is left
  const [expense] = await loadExpenses(q, id);
  if (!expense) throw new Bad('That expense was not found.');
  return expense;
}
export const loadTripList = async (q: Queryable) =>
  (await q.query<Trip>('SELECT id, truck_id, driver_id, from_place, to_place, started_at, ended_at FROM trip ORDER BY started_at DESC, id DESC')).rows;

/** What the monthly costs and salaries come to between two dates, never before the records began. */
async function spreadBetween(db: Db, input: Input) {
  const now = today(), start = await startDay(db), asked = readDay(input.from, 'to start from') ?? firstDayOf(now), from = start && start > asked ? start : asked, to = readDay(input.to, 'to end on') ?? now;
  await driverBalances(db); // it saves the salaries of finished months first
  return { from, to, costs: Object.fromEntries((await loadCosts(db)).map(c => [c.id, costBetween(c, from, to)])), salaries: await salariesBetween(db, from, to) };
}
export const expensesPage = async (db: Db, input: Input) => ({
  within: await spreadBetween(db, input),
  expenses: await loadExpenses(db), costs: await loadCosts(db), trips: await loadTripList(db),
  trucks: (await db.query('SELECT id, name, salary FROM truck ORDER BY id')).rows,
  drivers: (await db.query('SELECT id, name, truck_id FROM driver ORDER BY name, id')).rows,
  /** Bills from before the records began. */
  old: (await loadOldMoney(db)).filter(m => m.kind === 'bill')
});

export function readPaidBy(input: Input) {
  const paidBy = PAID_BY.find(p => p === input.paidBy);
  if (!paidBy) throw new Bad('Choose who paid: business, driver, or not known.');
  return paidBy;
}
/** The driver who paid: the one chosen, or else the driver of the trip or truck. */
export async function readPayer(q: Queryable, input: Input, paidBy: PaidBy, trip: Trip | undefined, truckId: number | null) {
  if (paidBy !== 'driver') return null;
  const driverId = input.driverId === undefined
    ? trip?.driver_id ?? (await q.query<{ id: number }>('SELECT id FROM driver WHERE truck_id = $1', [truckId])).rows[0]?.id
    : readId(input.driverId, NO_DRIVER);
  if (!driverId) throw new Bad('Choose which driver paid.');
  return driverId;
}

type Likely = Pick<ExpenseRow, 'diary' | 'truck_id' | 'amount' | 'spent_on'>;
/** The same amount for the same truck, a few days apart at most. */
const looksSame = (a: Likely, b: Likely, days: number) => !a.diary && !b.diary && a.truck_id === b.truck_id && a.amount === b.amount && Math.abs(Date.parse(a.spent_on) - Date.parse(b.spent_on)) <= days * 86_400_000;

/** Expenses that may be in twice, and those nobody knows who paid. */
export async function expenseItems(q: Queryable) {
  const expenses = (await loadExpenses(q)).filter(e => e.amount).sort((a, b) => a.id - b.id), { sameDays } = await loadLimits(q);
  return expenses.flatMap((e, i) => {
    const about = { truck_id: e.truck_id, from: e.spent_on, fix: ['Open expense', `/expenses?expense=${e.id}`] as [string, string] }, name = `${e.what}, ${rupees(e.amount)}`;
    const same = expenses.slice(0, i).findLast(o => e.diary ? o.diary && o.trip_id === e.trip_id : looksSame(o, e, sameDays)), unknown = sum(e.payments.filter(p => p.paid_by === 'unknown'));
    return [
      ...(same ? [reviewItem({ ...about, kind: 'same-expense', much: rupees(e.amount), key: [same.id, e.id], figures: [same.amount, e.amount, same.spent_on, e.spent_on], group: 2, stops: true, trip_ids: [...new Set([same.trip_id, e.trip_id])].filter(id => id !== null),
        text: e.diary ? `Two diary totals for one trip: ${rupees(same.amount)} and ${rupees(e.amount)}.` : `Entered twice? ${name}, and ${same.what} on ${sayDay(same.spent_on)}.` })] : []),
      ...(unknown ? [reviewItem({ ...about, kind: 'payer', much: rupees(unknown), key: ['expense', e.id], figures: [unknown], group: 4, text: `${name}: not known who paid.` })] : [])
    ];
  });
}

/** Notes again which trip each truck expense happened on, after the truck's trips changed. */
export async function noteTrips(tx: Queryable, save: Save, truckId: number) {
  const trips = await loadTripList(tx);
  for (const { id, trip_id, spent_on } of (await tx.query<ExpenseRow>("SELECT id, trip_id, spent_on FROM expense WHERE counts_in = 'truck' AND truck_id = $1 ORDER BY id", [truckId])).rows) {
    const on = tripOn(trips, truckId, spent_on)?.id ?? null;
    if (on !== trip_id) await save({ record: 'expense', id, values: { trip_id: on }, reason: 'The trips of the truck changed' });
  }
}
/** Takes a trip that is about to be deleted off the truck expenses that note it. */
export async function dropTripNotes(tx: Queryable, save: Save, tripId: number) {
  for (const { id } of (await tx.query<ExpenseRow>("SELECT id FROM expense WHERE counts_in = 'truck' AND trip_id = $1 ORDER BY id", [tripId])).rows) await save({ record: 'expense', id, values: { trip_id: null }, reason: 'The trip was deleted' });
}

/** Where an expense belongs. A truck expense also notes the trip the truck was on that day, but lowers only the truck's profit. */
function readPlace(input: Input, trips: Trip[], countsIn: ExpenseRow['counts_in'], spentOn: (trip?: Trip) => string) {
  if (countsIn === 'other') return { trip: undefined, truckId: null, spentOn: spentOn() };
  if (countsIn === 'truck') {
    const truckId = readId(input.truckId, NO_TRUCK), day = spentOn();
    if (!truckId) throw new Bad('Choose the truck.');
    return { trip: tripOn(trips, truckId, day), truckId, spentOn: day };
  }
  const tripId = readId(input.tripId, NO_TRIP), trip = trips.find(t => t.id === tripId);
  if (!trip) throw new Bad(tripId ? NO_TRIP : 'Choose the trip.');
  return { trip, truckId: trip.truck_id, spentOn: spentOn(trip) };
}

/** With `diary`, the entry is a trip's diary total: one trip expense in the driver's cash, with nothing else to fill in. */
export const saveExpense = (db: Db, person: Person, input: Input, id?: number) => transact(db, person, input, async (tx, save) => {
  const old = id === undefined ? undefined : await oneExpense(tx, id), diary = old ? old.diary : input.diary === true;
  if (old) refuseOldForm(input.version, old.version);
  const countsIn = diary ? 'trip' : GROUPS.find(g => g === input.countsIn);
  if (!countsIn) throw new Bad('Choose a trip expense, a truck expense or other.');
  const { trip, truckId, spentOn } = readPlace(input, await loadTripList(tx), countsIn,
    trip => readDay(input.spentOn, 'of the expense') ?? old?.spent_on ?? (trip?.ended_at ? dayInIndia(trip.ended_at) : today()));
  const what = diary ? 'Diary total' : text(input.what).slice(0, 400);
  if (!what) throw new Bad('Enter what it was for.');
  const amount = needMoney(input.amount, diary ? 'the diary total' : 'the full amount');

  // Several payments are changed one by one. A single one is part of this form.
  let paid: { amount: number; paid_by: PaidBy; driver_id: number | null } | undefined;
  if (!old || old.payments.length < 2) {
    const part = !diary && Boolean(input.part), now = part ? readMoney(input.paidNow, 'the amount paid now') : amount;
    if (now === null) throw new Bad('Enter the amount paid now. Use 0 if nothing is paid yet.');
    if (part && now >= amount) throw new Bad('The amount paid now must be less than the full amount.');
    const paid_by = diary ? 'driver' : now || input.paidBy !== undefined ? readPaidBy(input) : 'unknown';
    paid = { amount: now, paid_by, driver_id: await readPayer(tx, input, paid_by, trip, truckId) };
  } else if (sum(old.payments) > amount) throw new Bad(`${rupees(sum(old.payments))} is already paid on this bill. Correct the payments first.`);

  if (input.notSame !== true) {
    const others = (await loadExpenses(tx)).filter(e => e.id !== id && e.amount);
    if (diary && old?.trip_id !== trip!.id) {
      const same = others.find(e => e.diary && e.trip_id === trip!.id);
      if (same) throw new Ask(`A diary total of ${rupees(same.amount)} is already saved for this trip. Is this the same one?`, 'notSame', ['Yes, do not add', 'No, add it']);
    } else if (!diary && !(old && old.amount === amount && old.truck_id === truckId && old.spent_on === spentOn)) {
      const { sameDays } = await loadLimits(tx), same = others.find(e => looksSame(e, { diary, truck_id: truckId, amount, spent_on: spentOn }, sameDays));
      if (same) throw new Ask(`${same.what} for ${rupees(amount)} on ${sayDay(same.spent_on)} is already saved${truckId ? ' for this truck' : ''}. Is this the same one?`, 'notSame', ['Yes, do not add', 'No, add it']);
    }
  }

  const reason = readReason(input);
  const saved = await save({ record: 'expense', id, reason, values: {
    what, diary, counts_in: countsIn, trip_id: trip?.id ?? null, truck_id: countsIn === 'truck' ? truckId : null, amount, spent_on: spentOn
  } });
  const payment = old?.payments[0];
  if (paid && (paid.amount || payment)) await save({ record: 'payment', id: payment?.id, reason, values: {
    expense_id: saved.id, ...paid, paid_on: payment && payment.paid_on !== old!.spent_on ? payment.paid_on : spentOn // a payment made on the day moves with it
  } });
  return saved;
});
const sayDay = (day: string) => new Date(day + 'T00:00Z').toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });

/** Pays more of a bill, or corrects a saved payment. */
export const savePayment = (db: Db, person: Person, input: Input, id?: number) => transact(db, person, input, async (tx, save) => {
  const expenseId = id === undefined ? readId(input.expenseId, 'That bill was not found.')
    : (await tx.query<{ expense_id: number }>('SELECT expense_id FROM payment WHERE id = $1', [id])).rows[0]?.expense_id;
  if (!expenseId) throw new Bad(id === undefined ? 'Choose the bill.' : 'That payment was not found.');
  const bill = await oneExpense(tx, expenseId), old = bill.payments.find(p => p.id === id), left = leftWithout(bill.amount, bill.payments, id);
  if (old) refuseOldForm(input.version, bill.version);
  const amount = needMoney(input.amount, 'the amount paid');
  if (amount > left) throw new Bad(left ? `Only ${rupees(left)} is left on this bill.` : 'Nothing is left to pay on this bill.');
  const paid_by = readPaidBy(input), paid_on = readDay(input.paidOn, 'it was paid') ?? old?.paid_on ?? today();
  const driver_id = await readPayer(tx, input, paid_by, (await loadTripList(tx)).find(t => t.id === bill.trip_id), bill.truck_id);
  return save({ record: 'payment', id, values: { expense_id: bill.id, amount, paid_by, driver_id, paid_on }, reason: readReason(input) });
});
