// The Home page: each truck's profit between two dates, and Needs review.
import { Bad } from './bad.ts';
import { addDays, firstDayOf, lastDayOf } from './cost-rules.js';
import { loadCosts } from './costs.ts';
import type { Db } from './db.ts';
import { driverBalances, salariesBetween } from './drivers.ts';
import { dayInIndia, daysSince } from './expense-rules.js';
import { loadExpenses } from './expenses.ts';
import { idleTolls, keepTolls } from './fastag.ts';
import { coversTrip, type Statement } from './fastag-rules.ts';
import { fuelPage } from './fuel.ts';
import type { Limits } from './limit-rules.js';
import { loadLimits } from './limits.ts';
import type { Person } from './people.ts';
import { loadOldMoney } from './old-money.ts';
import { paperItems } from './papers.ts';
import { readDay, rupees, text, today, type Input } from './read.ts';
import { transact } from './records.ts';
import { openItems, reviewItem, type Item } from './review-items.ts';
import { recordItems } from './review.ts';
import { isMatched } from './opening.ts';
import { firstFullMonth, startDay, startOf } from './start-date.ts';
import { isUnusual, tripsPage } from './trips.ts';
import { endedWithin, freightOf, splitProfit, steadyTotal, truckProfit, type Dates } from './truck-profit.ts';

/** Closed trips whose profit changed after the month they count in: when it last did, and the first figure. */
async function laterChanges(db: Db) {
  const rows = (await db.query<{ id: number; at: string; was: number; ended_at: string }>(
    `SELECT t.id, c.at, (c.old_values->>'profit')::int AS was, t.ended_at FROM change c JOIN trip t ON t.id = c.record_id
     WHERE c.record = 'trip' AND t.closed_at IS NOT NULL AND c.old_values->>'profit' IS NOT NULL ORDER BY c.id`)).rows;
  const late = rows.filter(r => dayInIndia(r.at) > lastDayOf(dayInIndia(r.ended_at)));
  return new Map([...Map.groupBy(late, r => r.id)].map(([id, list]) => [id, { on: dayInIndia(list.at(-1)!.at), was: list[0]!.was }]));
}

type Trips = Awaited<ReturnType<typeof tripsPage>>;
type Balances = Awaited<ReturnType<typeof driverBalances>>;
/** What the trips, trucks, drivers and statements still wait for. */
function tripItems({ trips, trucks, old }: Trips, balances: Balances, limits: Limits, uploadedTo: string | null) {
  const items: Item[] = [], add = (item: Parameters<typeof reviewItem>[0]) => { items.push(reviewItem(item)); };
  for (const t of trips) {
    const about = { key: [t.id], truck_id: t.truck_id, fix: ['Open trip', `/trips?trip=${t.id}`] as [string, string] }, name = `${t.from_place} to ${t.to_place}`;
    if (isUnusual(t.freight)) add({ ...about, kind: 'freight', much: rupees(t.freight), figures: [t.freight], group: 2, from: t.started_at, text: `${name}: freight ${rupees(t.freight)} is far from usual. Possible cause: wrong entry.` });
    if (t.due < 0 && t.receipts.some(r => r.amount)) add({ ...about, kind: 'over', much: rupees(-t.due), figures: [t.due], group: 2, from: t.ended_at ?? t.started_at, text: `${name}: ${rupees(-t.due)} more received than due. Possible cause: extra payment or wrong entry.` });
    if (t.stage === 'running') {
      const days = daysSince(t.started_at);
      if (days >= limits.tripDays) add({ ...about, kind: 'long-trip', much: `${days} days`, figures: [t.started_at], group: 4, from: t.started_at, text: `${name}: still running after ${days} days.` });
      continue;
    }
    if (t.due > 0 && t.due_on && t.due_on < today()) add({ ...about, kind: 'overdue', much: rupees(t.due), figures: [t.due, t.due_on], group: 3, from: t.due_on, text: `${name}: ${rupees(t.due)} overdue.` });
    if (t.proof_late) add({ ...about, kind: 'proof', much: 'Not sent', figures: [t.ended_at!], group: 3, from: t.ended_at!, text: `${name}: delivery proof not sent.` });
    if (t.stage === 'delivered' && t.missing.includes('diary') && daysSince(t.ended_at!) >= limits.diaryDays)
      add({ ...about, kind: 'diary', much: 'Missing', figures: [t.ended_at!], group: 4, from: t.ended_at!, text: `${name}: diary total not entered.`, fix: ['Enter diary total', `/expenses?diary=${t.id}`] });
    if (t.stage === 'delivered' && t.missing.includes('bhatta')) add({ ...about, kind: 'bhatta', much: 'Missing', group: 2, from: t.ended_at!, text: `${name}: driver bhatta not entered.` });
  }
  for (const m of old) if (m.left > 0 && m.due_on && m.due_on < today()) add({ kind: 'old-freight', much: rupees(m.left), key: [m.id], figures: [m.left, m.due_on], group: 3, truck_id: null, from: m.due_on, text: `${m.name}: ${rupees(m.left)} overdue.`, fix: ['Open freight', `/trips?old=${m.id}`] });
  for (const k of trucks) if (k.suggest_idle) add({ kind: 'still', much: `${daysSince(k.still_since!)} days`, key: [k.id], figures: [k.still_since!], group: 4, truck_id: k.id, from: k.still_since!, text: 'Not moving since then. Idle?', fix: ['Mark idle', `/trips?idle=${k.id}`] });
  for (const d of balances.drivers) if (d.salary_missing) add({ kind: 'salary', much: 'Missing', key: [d.id], group: 2, truck_id: d.truck_id, from: today(), when: '', text: `${d.name}: salary not set.`, fix: ['Open Settings', '/settings'] });
  const { nobody } = balances;
  if (nobody.length) add({ kind: 'no-driver', much: rupees(Math.abs(nobody.at(-1)!.balance)), key: [], figures: [nobody.length, nobody.at(-1)!.balance], group: 2, truck_id: null, from: nobody[0]!.on, when: '', text: 'Driver not chosen on some trips.', fix: ['Open Drivers', '/expenses#drivers'] });
  const last = uploadedTo ?? trips.at(-1)?.started_at;
  if (last && daysSince(last) >= limits.statementDays) add({ kind: 'statement', much: uploadedTo ? `${daysSince(uploadedTo)} days` : 'Missing', key: [], figures: [uploadedTo ?? 'none'], group: 4, truck_id: null, from: last, when: '', text: uploadedTo ? `FASTag statement not uploaded since ${dayInWords(uploadedTo)}.` : 'No FASTag statement uploaded yet.', fix: ['Upload statement', '/expenses?upload#fastag'] });
  return items;
}
const dayInWords = (at: string) => new Date(at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });

/** The whole list of Needs review, in the order of the spec: by group, and in each the oldest first. Renewals come last, or first once something has expired. The pages that Home also needs come with it. */
async function needsReview(db: Db) {
  const balances = await driverBalances(db), fuel = await fuelPage(db), records = await recordItems(db, { fuel: fuel.items }), trips = await tripsPage(db, records);
  const uploadedTo = (await db.query<{ at: string | null }>('SELECT max(covers_to) AS at FROM statement')).rows[0]!.at, names = new Map(trips.trucks.map(k => [k.id, k.name]));
  const items = [...records, ...await openItems(db, tripItems(trips, balances, await loadLimits(db), uploadedTo)), ...await paperItems(db)];
  const top = items.find(i => i.expired)?.group, place = (i: Item) => i.group === top ? 0 : i.group;
  items.sort((a, b) => place(a) - place(b) || a.at.localeCompare(b.at));
  return { balances, fuel, trips, items: items.map(i => ({ ...i, title: i.truck_id === null ? 'All trucks' : names.get(i.truck_id)! })) };
}

/** A person looked at something and found it to be fine. It returns only if its figures change. */
export async function checkItem(db: Db, person: Person, input: Input) {
  const item = (await needsReview(db)).items.find(i => i.id === input.id), note = text(input.note).slice(0, 300) || null;
  if (!item || item.figures !== input.figures) throw new Bad('This has changed. Reload the page and try again.');
  if (!item.can_check) throw new Bad('This cannot be marked as fine. Put the record right.');
  if (item.group === 1 && !note) throw new Bad('Write what you found.');
  return transact(db, person, input, async (tx, save) => {
    if (item.toll_ids.length) await keepTolls(tx, save, item.toll_ids, note);
    const again = (await tx.query<{ id: number }>('SELECT id FROM review_check WHERE item = $1 AND figures = $2', [item.id, item.figures])).rows[0];
    return save({ record: 'review_check', id: again?.id, reason: note, values: { item: item.id, figures: item.figures, title: item.title, words: [item.when, item.text].filter(Boolean).join(': '), note, checked_at: new Date().toISOString() } });
  });
}

/** The earlier dates that a period is compared with: the same days of the month before for this month, or the 7 days before the last 7. Any other period has none. */
function datesBefore({ from, to }: Dates, compare: unknown): Dates | null {
  if (compare === 'month') {
    const last = addDays(from, -1), same = `${last.slice(0, 8)}${to.slice(8)}`;
    return { from: firstDayOf(last), to: to === lastDayOf(to) || same > last ? last : same };
  }
  return compare === 'week' ? { from: addDays(from, -7), to: addDays(from, -1) } : null;
}

/** Everything about the chosen dates: the Home page, and the records it was worked out from. The cash list and the Excel file use the same, so their figures cannot differ. */
export async function gatherHome(db: Db, input: Input) {
  const now = today(), asked = readDay(input.from, 'to start from') ?? firstDayOf(now), to = readDay(input.to, 'to end on') ?? now;
  if (to < asked) throw new Bad('The To date cannot be before the From date.');
  // Nothing counts from before the records began, also not a cost that was already running.
  const start = await startDay(db), from = start && start > asked && start <= to ? start : asked, isEarlier = Boolean(start && to < start);
  // First, because it also adds the salaries of finished months.
  const { balances, fuel, trips: { trips, trucks }, items } = await needsReview(db), old = await loadOldMoney(db);
  const [tolls, costs, expenses, changes] = await Promise.all([idleTolls(db), isEarlier ? [] : loadCosts(db), loadExpenses(db), laterChanges(db)]);
  const dates = { from, to }, month = { from: firstDayOf(now), to: lastDayOf(now) }, salaries = await salariesBetween(db, from, to);
  const ended = endedWithin(trips, dates).reverse(), facts = { trips, costs, salaries, expenses: expenses.toReversed(), idleFuel: fuel.idle, idleTolls: tolls };
  // Only for the month so far, which still grows.
  const growing = from === month.from && to === now && now < month.to ? await salariesBetween(db, month.from, month.to) : null;

  const statements = (await db.query<Statement>('SELECT covers_from, covers_to FROM statement')).rows;
  // A statement begins with its first entry, so one that begins during the first day holds that day.
  const over = to < now && coversTrip(startOf(addDays(from, 1)), startOf(addDays(to, 1)), statements);
  const isFinal = (own: typeof ended) => over && own.every(t => t.stage === 'closed' || (t.stage === 'cancelled' && !t.missing.length));

  const perTruck = trucks.map(({ id, name, idle }, index) => {
    const place = { id, index, of: trucks.length }, last = trips.find(t => t.truck_id === id), own = ended.filter(t => t.truck_id === id);
    return {
      id, name, idle, ...truckProfit(place, facts, dates), freight: freightOf(own), final: isFinal(own), estimated: own.some(t => t.estimated), trips: own.map(t => ({ ...t, changed: changes.get(t.id) ?? null })),
      last: last ? { stage: last.stage, from_place: last.from_place, to_place: last.cancel_place ?? last.to_place, ended_at: last.ended_at } : null,
      salary_missing: balances.drivers.some(d => d.truck_id === id && d.salary_missing),
      month: growing && { so_far: steadyTotal(place, costs, salaries, dates), full: steadyTotal(place, costs, growing, month) }
    };
  });

  // The app's figures are being compared with the old way of working until the owner says that its first full month matches. Without a start date, until that month is over.
  // The month the records began in is never full: trips that were under way are not in it.
  const began = trips.length ? dayInIndia(trips.at(-1)!.started_at) : null, full = began && (began === firstDayOf(began) ? lastDayOf(began) : firstFullMonth(began).to);
  // Only dates that the records hold in full can be compared.
  const earlier = from === asked ? datesBefore(dates, input.compare) : null, first = start ?? began;
  let before = null;
  if (earlier && first && earlier.from >= first) {
    const own = endedWithin(trips, earlier), paid = { ...facts, salaries: await salariesBetween(db, earlier.from, earlier.to) };
    const each = trucks.map(({ id }, index) => truckProfit({ id, index, of: trucks.length }, paid, earlier)), profit = each.reduce((all, k) => all + k.profit, 0);
    before = { ...earlier, profit, split: splitProfit(own, each.flatMap(k => k.lines), costs, profit, earlier) };
  }
  const profit = perTruck.reduce((all, k) => all + k.profit, 0), waiting = [...trips.filter(t => t.stage !== 'running' && t.due > 0).map(t => ({ left: t.due, due_on: t.due_on })), ...old.filter(m => m.kind === 'freight')];
  const page = {
    from, to, today: now, trucks: perTruck, profit, before,
    split: splitProfit(ended, perTruck.flatMap(k => k.lines), costs, profit, dates),
    final: isFinal(ended), estimated: ended.some(t => t.estimated), checking: start ? !await isMatched(db) : Boolean(full && now <= full), first_month: Boolean(start && to >= start && from <= lastDayOf(start)),
    trips_done: ended.filter(t => t.stage !== 'cancelled').length, due: waiting.reduce((all, w) => all + w.left, 0), overdue: waiting.reduce((all, w) => all + (w.due_on && w.due_on < now ? w.left : 0), 0),
    review: items, checked: (await db.query('SELECT id, title, words, note, checked_at FROM review_check ORDER BY id DESC LIMIT 100')).rows
  };
  return { page, trips, trucks, old, balances, costs, expenses, salaries };
}
export const homePage = async (db: Db, input: Input) => (await gatherHome(db, input)).page;
