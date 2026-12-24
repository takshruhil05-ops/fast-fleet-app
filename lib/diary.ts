// Diary pages: one photographed page and the lines typed from it. Each line becomes an expense or a freight receipt of its own,
// which holds the amount and trip; the line keeps the driver's words and links to it.
import { Ask, Bad } from './bad.ts';
import { categories } from './categories.ts';
import type { Db, Queryable } from './db.ts';
import { dayInIndia, diaryTotals } from './expense-rules.js';
import { findCategory, loadExpenses, loadTripList, writeExpense, type Trip } from './expenses.ts';
import { attachPhotos, hasPhoto, photosOf, type PhotoFiles } from './photos.ts';
import type { Person } from './people.ts';
import { readDay, readId, readMoney, readReason, rupees, text, today, type Input } from './read.ts';
import { latestChanges, refuseOldForm, transact, type Save } from './records.ts';
import { oneTrip, writeReceipt } from './trips.ts';

type GoesTo = import('./expense-rules.js').GoesTo;
const MAX_LINES = 100, NO_TRIP = 'That trip was not found.';
type PageRow = { id: number; trip_id: number; driver_id: number; written_on: string; written_total: number | null };
type LineRow = {
  id: number; page_id: number; words: string | null; unclear: boolean; expense_id: number | null; receipt_id: number | null; waiting: 'fuel' | 'owner' | 'freight' | null;
  /** The receipt was saved before the page, so the line does not own it. */
  linked: boolean;
  /** From the record the line became. */
  amount: number; trip_id: number | null; category_id: number | null; goesTo: GoesTo;
};
type Page = PageRow & { lines: LineRow[] };

async function loadPages(q: Queryable, id: number | null = null) {
  const pages = (await q.query<PageRow>('SELECT * FROM diary_page WHERE $1::int IS NULL OR id = $1 ORDER BY written_on DESC, id DESC', [id])).rows;
  const lines = Map.groupBy((await q.query<LineRow>(
    `SELECT l.id, l.page_id, l.words, l.unclear, l.expense_id, l.receipt_id, l.waiting, l.linked, e.category_id,
       coalesce(e.amount, r.amount, l.waiting_amount) AS amount, coalesce(e.trip_id, r.trip_id, l.waiting_trip_id) AS trip_id,
       coalesce(e.counts_in, l.waiting, 'freight') AS "goesTo"
     FROM diary_line l LEFT JOIN expense e ON e.id = l.expense_id LEFT JOIN freight_receipt r ON r.id = l.receipt_id
     WHERE $1::int IS NULL OR l.page_id = $1 ORDER BY l.position, l.id`, [id])).rows, l => l.page_id);
  const photos = await photosOf(q, 'diary_page'), latest = await latestChanges(q, ['diary_page', 'diary_line', 'expense', 'payment', 'freight_receipt']);
  const payments = Map.groupBy((await q.query<{ id: number; expense_id: number }>('SELECT p.id, p.expense_id FROM payment p JOIN diary_line l ON l.expense_id = p.expense_id')).rows, p => p.expense_id);
  return pages.map(p => {
    const mine = lines.get(p.id) ?? [];
    const version = Math.max(latest('diary_page', p.id), ...mine.flatMap(l => [
      latest('diary_line', l.id), latest('expense', l.expense_id), latest('freight_receipt', l.receipt_id), ...(payments.get(l.expense_id ?? 0) ?? []).map(y => latest('payment', y.id))]));
    return { ...p, version, lines: mine, totals: diaryTotals(mine, p.written_total), photos: photos.get(p.id) ?? [] };
  });
}

export const expensesPage = async (db: Db) => ({
  expenses: await loadExpenses(db), pages: await loadPages(db), categories: await categories(db), trips: await loadTripList(db),
  trucks: (await db.query('SELECT id, name FROM truck ORDER BY id')).rows,
  drivers: (await db.query('SELECT id, name, truck_id FROM driver ORDER BY name, id')).rows
});

type TypedLine = { number: number; line: Input; old: LineRow | undefined };
/** The lines with something typed on them. `number` is the line's place in the form. */
function readLines(input: Input, page: Page | undefined): TypedLine[] {
  const typed = input.lines ?? [];
  if (!Array.isArray(typed) || typed.length > MAX_LINES) throw new Bad(`A page can have up to ${MAX_LINES} lines.`);
  return typed.flatMap((line: Input | null, number): TypedLine[] => {
    if (typeof line !== 'object' || !line) throw new Bad('The page could not be read.');
    if (line.id !== undefined) {
      const old = page?.lines.find(l => l.id === line.id);
      if (!old) throw new Bad('This page has changed since the form was opened. Reload the page and try again.');
      return [{ number, line, old }];
    }
    return text(line.words) || text(line.amount) || text(line.what) ? [{ number, line, old: undefined }] : [];
  });
}

export const saveDiaryPage = (db: Db, files: PhotoFiles, person: Person, input: Input, id?: number) => transact(db, person, async (tx, save) => {
  const old = id === undefined ? undefined : (await loadPages(tx, id))[0];
  if (id !== undefined && !old) throw new Bad('That diary page was not found.');
  if (old) refuseOldForm(input.version, old.version);
  const trips = await loadTripList(tx), tripId = readId(input.tripId, NO_TRIP);
  if (!tripId) throw new Bad('Choose the trip. A line can still go to another trip.');
  const trip = trips.find(t => t.id === tripId);
  if (!trip) throw new Bad(NO_TRIP);
  const driver_id = input.driverId === undefined ? old?.driver_id ?? trip.driver_id : readId(input.driverId, 'That driver was not found.');
  if (!driver_id) throw new Bad('Choose the driver who wrote this page.');
  const written_on = readDay(input.writtenOn, 'of the page') ?? old?.written_on ?? (trip.ended_at ? dayInIndia(trip.ended_at) : today());
  const lines = readLines(input, old);

  const page: PageRow = { id: 0, trip_id: tripId, driver_id, written_on, written_total: readMoney(input.writtenTotal, 'the total the driver wrote') };
  const { id: _, ...values } = page;
  page.id = (await save({ record: 'diary_page', id, values, reason: readReason(input) })).id;
  await attachPhotos(tx, save, files, input, 'diary_page', page.id);
  for (const line of lines) {
    try { await writeLine(tx, save, input, trips, page, old, line); }
    catch (e) {
      if (e instanceof Ask) throw new Ask(`Line ${line.number + 1}: ${e.message}`, e.key, e.answers, e.otherKey);
      throw e instanceof Bad ? new Bad(`Line ${line.number + 1}: ${e.message}`) : e;
    }
  }

  // Checked after saving, on the real records. Throwing here takes the save back.
  const all = await loadPages(tx), saved = all.find(p => p.id === page.id)!;
  if (!saved.lines.length && !await hasPhoto(tx, 'diary_page', page.id)) throw new Bad('Type at least one line, or add the photo and type it later.');
  const firstTyped = !old?.lines.length && saved.lines.length > 0 && input.notSame !== true;
  if (firstTyped && all.some(p => p.id !== page.id && p.trip_id === tripId && samePage(p.lines, saved.lines))) throw new Ask('A page with these amounts is already saved for this trip. Is this the same page?', 'notSame', ['Yes, do not add', 'No, add it']);
  return { id: page.id };
});

/** Two pages look the same when every line of the shorter one is also on the other. One line in common is not enough, unless it is all there is. */
function samePage(a: LineRow[], b: LineRow[]) {
  const [short, long] = a.length < b.length ? [a, [...b]] : [b, [...a]];
  if (!short.length || (short.length === 1 && long.length > 1)) return false;
  return short.every(line => {
    const at = long.findIndex(l => l.amount === line.amount && l.goesTo === line.goesTo && l.category_id === line.category_id);
    if (at >= 0) long.splice(at, 1); // so two equal lines need two matches
    return at >= 0;
  });
}

async function writeLine(tx: Queryable, save: Save, input: Input, trips: Trip[], page: PageRow, oldPage: Page | undefined, { number, line, old }: TypedLine) {
  // Only a saved expense that was since taken off its trip can have none.
  const noTrip = line.tripId === 'none' && old?.expense_id != null && old.trip_id === null;
  const trip = noTrip ? null : trips.find(t => t.id === (readId(line.tripId, NO_TRIP) ?? page.trip_id));
  if (trip === undefined) throw new Bad(NO_TRIP);
  const amount = readMoney(line.amount, 'the amount');
  // Lowering a saved line to zero is how a wrong one is taken out until records can be deleted.
  if (amount === null || (!old && !amount)) throw new Bad(old ? 'Enter the amount. Use 0 to take the line out.' : 'Enter the amount, more than ₹0.');
  const what = text(line.what), became = old?.expense_id ? 'expense' : old?.receipt_id ? 'freight' : old?.waiting ?? null;
  const wanted = /^\d{1,9}$/.test(what) ? 'expense' : what === 'freight' || what === 'fuel' || what === 'owner' ? what : null;
  if (!wanted) throw new Bad('Choose what it was for.');
  if (became && became !== wanted) throw new Bad('A saved line keeps its type. Change its amount to 0 and add a new line instead.');

  const link = { expense_id: null as number | null, receipt_id: null as number | null, linked: false, waiting: null as string | null, waiting_trip_id: null as number | null, waiting_amount: null as number | null };
  const wait = (kind: string) => Object.assign(link, { waiting: kind, waiting_trip_id: trip!.id, waiting_amount: amount });
  if (wanted === 'expense') link.expense_id = await writeCost(tx, save, input, page, oldPage, old, trip, Number(what), amount, number);
  else if (wanted !== 'freight') wait(wanted);
  // A receipt that was there before the page is let go of, not emptied, when the line is taken out.
  else if (!amount && (old!.linked || !old!.receipt_id)) wait('freight');
  else Object.assign(link, await writeFreight(tx, save, input, page, oldPage, old, trip!.id, amount, number));
  await save({ record: 'diary_line', id: old?.id, values: {
    page_id: page.id, position: number, words: text(line.words).slice(0, 300) || null, unclear: Boolean(line.unclear), ...link
  } });
}

/** An expense line. The driver paid it in cash, unless its expense was corrected since. */
async function writeCost(tx: Queryable, save: Save, input: Input, page: PageRow, oldPage: Page | undefined, old: LineRow | undefined, trip: Trip | null, categoryId: number, amount: number, number: number) {
  const category = await findCategory(tx, categoryId), usual = category.kind === 'trip' ? 'trip' : 'truck';
  if (!old) {
    const base = { category, tripId: trip!.id, truckId: trip!.truck_id, amount }, key = `lineNotSame${number}`;
    const same = input[key] !== true && (await loadExpenses(tx)).find(e => e.page_id === null && e.trip_id === base.tripId && e.category_id === categoryId && e.amount === amount);
    if (same) throw new Ask(`${category.name} for ${rupees(amount)} is already saved for this trip, outside this page. Is this the same one?`, key, ['Yes, change this page', 'No, add it']);
    return (await writeExpense(tx, save, { ...base, countsIn: usual, spentOn: page.written_on, noReceipt: category.no_receipt, paid: { amount, paidBy: 'driver', driverId: page.driver_id } })).id;
  }
  const now = (await loadExpenses(tx, old.expense_id))[0]!, [payment] = now.payments;
  // Whatever still follows the page changes with it: the date, the driver, and a payment for the full amount.
  const paid = payment && now.payments.length === 1 && payment.amount === now.amount
    ? { amount, paidBy: payment.paid_by, driverId: payment.driver_id === oldPage!.driver_id ? page.driver_id : payment.driver_id } : undefined;
  return (await writeExpense(tx, save, {
    category, tripId: trip?.id ?? null, truckId: trip?.truck_id ?? now.truck_id, amount, id: now.id, paid,
    countsIn: !trip ? 'truck' : now.category_id === categoryId ? now.counts_in : usual,
    spentOn: now.spent_on === oldPage!.written_on ? page.written_on : now.spent_on, noReceipt: now.category_id === categoryId ? now.no_receipt : category.no_receipt
  })).id;
}

/** A line for freight the driver collected: a receipt against freight that is already counted. */
async function writeFreight(tx: Queryable, save: Save, input: Input, page: PageRow, oldPage: Page | undefined, old: LineRow | undefined, tripId: number, amount: number, number: number) {
  const same = `sameFreight${number}`, other = `newFreight${number}`;
  if (!old?.receipt_id && input[other] !== true) {
    const free = (await oneTrip(tx, tripId)).receipts.filter(r => r.received_by === 'driver' && r.amount === amount);
    for (const receipt of free) {
      if ((await tx.query('SELECT 1 FROM diary_line WHERE receipt_id = $1', [receipt.id])).rows[0]) continue;
      if (input[same] === true) return { receipt_id: receipt.id, linked: true };
      throw new Ask(`${rupees(amount)} of freight received by the driver is already saved for this trip. Is this the same one?`, other, ['Yes, link it', 'No, add it'], same);
    }
  }
  const saved = !old?.receipt_id ? undefined : (await tx.query<{ received_on: string; received_by: string }>('SELECT received_on, received_by FROM freight_receipt WHERE id = $1', [old.receipt_id])).rows[0];
  const receivedOn = !saved || saved.received_on === oldPage!.written_on ? page.written_on : saved.received_on;
  const { id } = await writeReceipt(tx, save, {
    tripId: String(tripId), amount: String(amount / 100), receivedBy: saved?.received_by ?? 'driver', receivedOn, notSame: true, moreOk: input.moreOk, rest: 'coming'
  }, old?.receipt_id ?? undefined);
  return { receipt_id: id, linked: old?.linked ?? false };
}
