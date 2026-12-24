// Trip and truck expenses, and the payments made for them: checks what was typed, then saves it.
import { Ask, Bad } from './bad.ts';
import { categories, type Category } from './categories.ts';
import type { Db, Queryable } from './db.ts';
import { leftToPay, leftWithout, sum, tripOn } from './expense-rules.js';
import { attachPhotos, photosOf, type PhotoFiles } from './photos.ts';
import type { Person } from './people.ts';
import { needMoney, readDay, readId, readMoney, readReason, rupees, text, today, type Input } from './read.ts';
import { latestChanges, refuseOldForm, transact, type Save } from './records.ts';

const PAID_BY = ['business', 'driver', 'unknown'] as const;
type PaidBy = typeof PAID_BY[number];
const SAME_WITHIN_DAYS = 3;

type ExpenseRow = {
  id: number; category_id: number; trip_id: number | null; truck_id: number; counts_in: 'trip' | 'truck'; amount: number; spent_on: string; note: string | null;
  no_receipt: boolean; page_id: number | null; words: string | null; unclear: boolean;
};
type Payment = { id: number; expense_id: number; amount: number; paid_by: PaidBy; driver_id: number | null; paid_on: string };
export type Trip = { id: number; truck_id: number; driver_id: number | null; from_place: string; to_place: string; started_at: string; ended_at: string | null };

/** Expenses with their payments, photos and what is left to pay, newest first. Only one when `id` is given. */
export async function loadExpenses(q: Queryable, id: number | null = null) {
  const rows = (await q.query<ExpenseRow>(
    `SELECT e.*, coalesce(e.truck_id, t.truck_id) AS truck_id, l.page_id, l.words, coalesce(l.unclear, false) AS unclear
     FROM expense e LEFT JOIN trip t ON t.id = e.trip_id LEFT JOIN diary_line l ON l.expense_id = e.id
     WHERE $1::int IS NULL OR e.id = $1 ORDER BY e.spent_on DESC, e.id DESC`, [id])).rows;
  const payments = Map.groupBy((await q.query<Payment>('SELECT * FROM payment WHERE $1::int IS NULL OR expense_id = $1 ORDER BY id', [id])).rows, p => p.expense_id);
  const photos = await photosOf(q, 'expense'), paymentPhotos = await photosOf(q, 'payment'), latest = await latestChanges(q, ['expense', 'payment']);
  return rows.map(e => {
    const paid = (payments.get(e.id) ?? []).map(p => ({ ...p, photos: paymentPhotos.get(p.id) ?? [] }));
    return { ...e, payments: paid, left: leftToPay(e.amount, paid), photos: photos.get(e.id) ?? [], version: Math.max(latest('expense', e.id), ...paid.map(p => latest('payment', p.id))) };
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

export async function findCategory(q: Queryable, id: number): Promise<Category> {
  const category = (await categories(q)).find(c => c.id === id);
  if (!category) throw new Bad('That category was not found.');
  if (category.kind === 'monthly') throw new Bad(`${category.name} is a monthly or yearly cost, not a single expense.`);
  return category;
}

type Paid = { amount: number; paidBy: PaidBy; driverId: number | null };
type NewExpense = {
  id?: number | undefined; category: Category; tripId: number | null; truckId: number; countsIn: 'trip' | 'truck'; amount: number; spentOn: string; noReceipt: boolean;
  note?: string | null; reason?: string | null;
  /** The one payment made with the expense. Leave out to keep the payments as they are. */
  paid?: Paid | null | undefined;
};
/** Saves an expense and the payment made with it, as part of a larger change. */
export async function writeExpense(tx: Queryable, save: Save, e: NewExpense) {
  const old = e.id === undefined ? undefined : await oneExpense(tx, e.id), alreadyPaid = sum(old?.payments ?? []);
  if (e.paid === undefined && alreadyPaid > e.amount) throw new Bad(`${rupees(alreadyPaid)} is already paid on this bill, so it cannot be ${rupees(e.amount)}. Correct the payments first.`);
  const { id } = await save({ record: 'expense', id: e.id, reason: e.reason ?? null, values: {
    category_id: e.category.id, trip_id: e.tripId, truck_id: e.tripId === null ? e.truckId : null, counts_in: e.countsIn, amount: e.amount, spent_on: e.spentOn,
    no_receipt: e.noReceipt, ...(e.note !== undefined && { note: e.note })
  } });
  const payment = old?.payments[0];
  if (e.paid && (e.paid.amount || payment)) await save({ record: 'payment', id: payment?.id, reason: e.reason ?? null, values: {
    expense_id: id, amount: e.paid.amount, paid_by: e.paid.paidBy, driver_id: e.paid.paidBy === 'driver' ? e.paid.driverId : null,
    paid_on: payment && payment.paid_on !== old!.spent_on ? payment.paid_on : e.spentOn // a payment made on the day moves with it
  } });
  return { id };
}

function readPaidBy(input: Input) {
  const paidBy = PAID_BY.find(p => p === input.paidBy);
  if (!paidBy) throw new Bad('Choose who paid: business, driver, or not known.');
  return paidBy;
}
/** The driver who paid: the one chosen, or else the driver of the trip or truck. */
async function readPayer(q: Queryable, input: Input, paidBy: PaidBy, trip: Trip | undefined, truckId: number) {
  if (paidBy !== 'driver') return null;
  const driverId = input.driverId === undefined
    ? trip?.driver_id ?? (await q.query<{ id: number }>('SELECT id FROM driver WHERE truck_id = $1', [truckId])).rows[0]?.id
    : readId(input.driverId, 'That driver was not found.');
  if (!driverId) throw new Bad('Choose which driver paid.');
  return driverId;
}

export const saveExpense = (db: Db, files: PhotoFiles, person: Person, input: Input, id?: number) => transact(db, person, async (tx, save) => {
  const old = id === undefined ? undefined : await oneExpense(tx, id);
  if (old) refuseOldForm(input.version, old.version);
  const truckId = readId(input.truckId, 'That truck was not found.');
  if (!truckId) throw new Bad('Choose the truck.');
  const categoryId = readId(input.categoryId, 'That category was not found.');
  if (!categoryId) throw new Bad('Choose what it was for.');
  const category = await findCategory(tx, categoryId);
  // Lowering a saved expense to zero is how a wrong one is taken out until records can be deleted.
  const amount = old ? readMoney(input.amount, 'the full amount') : needMoney(input.amount, 'the full amount');
  if (amount === null) throw new Bad('Enter the full amount. Use 0 to take this expense out.');
  const spentOn = readDay(input.spentOn, 'of the expense') ?? old?.spent_on ?? today();

  const trips = await loadTripList(tx);
  const tripId = input.tripId !== undefined ? readId(input.tripId, 'That trip was not found.') : old ? old.trip_id : tripOn(trips, truckId, spentOn)?.id ?? null;
  const trip = trips.find(t => t.id === tripId);
  if (tripId !== null && !trip) throw new Bad('That trip was not found.');
  if (trip && trip.truck_id !== truckId) throw new Bad('That trip is on another truck. Choose one of this truck\'s trips.');
  const countsIn = input.countsIn === 'trip' || input.countsIn === 'truck' ? input.countsIn : old && old.category_id === categoryId ? old.counts_in : category.kind === 'trip' ? 'trip' : 'truck';
  if (countsIn === 'trip' && !trip) throw new Bad('Choose the trip it belongs to, or count it as a truck cost.');

  let paid: Paid | undefined;
  if (!old || old.payments.length < 2) {
    const part = Boolean(input.part) && amount > 0, now = part ? readMoney(input.paidNow, 'the amount paid now') : amount;
    if (now === null) throw new Bad('Enter the amount paid now. Use 0 if nothing is paid yet.');
    if (part && now >= amount) throw new Bad('The amount paid now must be less than the full amount.');
    const known = now || input.paidBy !== undefined ? readPaidBy(input) : 'unknown';
    paid = { amount: now, paidBy: known, driverId: await readPayer(tx, input, known, trip, truckId) };
  }

  if (input.notSame !== true && amount && !(old && old.amount === amount && old.truck_id === truckId && old.spent_on === spentOn)) {
    const near = (day: string) => Math.abs(Date.parse(day) - Date.parse(spentOn)) <= SAME_WITHIN_DAYS * 86_400_000;
    const same = (await loadExpenses(tx)).find(e => e.id !== id && e.truck_id === truckId && e.amount === amount && near(e.spent_on));
    if (same) throw new Ask(`${(await findCategory(tx, same.category_id)).name} for ${rupees(amount)} on ${sayDay(same.spent_on)} is already saved for this truck. Is this the same one?`, 'notSame', ['Yes, do not add', 'No, add it']);
  }
  const saved = await writeExpense(tx, save, {
    id, category, tripId, truckId, countsIn, amount, spentOn, paid, note: text(input.note).slice(0, 300) || null, reason: readReason(input),
    noReceipt: input.receipt === 'none' ? true : input.receipt === 'yes' ? false : old?.no_receipt ?? category.no_receipt
  });
  await attachPhotos(tx, save, files, input, 'expense', saved.id);
  return saved;
});
const sayDay = (day: string) => new Date(day + 'T00:00Z').toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });

/** Pays more of a bill, or corrects a saved payment. */
export const savePayment = (db: Db, files: PhotoFiles, person: Person, input: Input, id?: number) => transact(db, person, async (tx, save) => {
  const expenseId = id === undefined ? readId(input.expenseId, 'That bill was not found.')
    : (await tx.query<{ expense_id: number }>('SELECT expense_id FROM payment WHERE id = $1', [id])).rows[0]?.expense_id;
  if (!expenseId) throw new Bad(id === undefined ? 'Choose the bill.' : 'That payment was not found.');
  const bill = await oneExpense(tx, expenseId), old = bill.payments.find(p => p.id === id), left = leftWithout(bill.amount, bill.payments, id);
  if (old) refuseOldForm(input.version, bill.version);
  const amount = old ? readMoney(input.amount, 'the amount paid') : needMoney(input.amount, 'the amount paid');
  if (amount === null) throw new Bad('Enter the amount paid. Use 0 if it was never paid.');
  if (amount > left) throw new Bad(left ? `Only ${rupees(left)} is left on this bill.` : 'Nothing is left to pay on this bill.');
  const paid_by = readPaidBy(input), paid_on = readDay(input.paidOn, 'it was paid') ?? old?.paid_on ?? today();
  const trip = (await loadTripList(tx)).find(t => t.id === bill.trip_id);
  const driver_id = await readPayer(tx, input, paid_by, trip, bill.truck_id);
  const saved = await save({ record: 'payment', id, values: { expense_id: bill.id, amount, paid_by, driver_id, paid_on }, reason: readReason(input) });
  await attachPhotos(tx, save, files, input, 'payment', saved.id);
  return saved;
});
