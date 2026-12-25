// The Home page: each truck's profit between two dates, and how much waits to be checked.
import { Bad } from './bad.ts';
import { addDays, costBetween, equalShare, firstDayOf, lastDayOf } from './cost-rules.js';
import { loadCosts } from './costs.ts';
import type { Db } from './db.ts';
import { driverBalances, salariesBetween } from './drivers.ts';
import { dayInIndia, sum } from './expense-rules.js';
import { loadExpenses } from './expenses.ts';
import { fastagPage, idleTolls } from './fastag.ts';
import { coversTrip, type Statement } from './fastag-rules.ts';
import { fuelPage } from './fuel.ts';
import { readDay, today, type Input } from './read.ts';
import { tripsPage } from './trips.ts';

/** One thing that lowers a truck's profit, apart from its trips. `shared` is one truck's part of `whole`. */
type Line = { kind: 'idle' | 'expense' | 'cost' | 'salary' | 'shared'; amount: number; what?: string; on?: string; fuel?: number; tolls?: number; whole?: number };

/** The start of a day in India. */
const startOf = (day: string) => new Date(`${day}T00:00+05:30`).toISOString();

/** Closed trips whose profit changed after the month they count in: when it last did, and the first figure. */
async function laterChanges(db: Db) {
  const rows = (await db.query<{ id: number; at: string; was: number; ended_at: string }>(
    `SELECT t.id, c.at, (c.old_values->>'profit')::int AS was, t.ended_at FROM change c JOIN trip t ON t.id = c.record_id
     WHERE c.record = 'trip' AND t.closed_at IS NOT NULL AND c.old_values->>'profit' IS NOT NULL ORDER BY c.id`)).rows;
  const late = rows.filter(r => dayInIndia(r.at) > lastDayOf(dayInIndia(r.ended_at)));
  return new Map([...Map.groupBy(late, r => r.id)].map(([id, list]) => [id, { on: dayInIndia(list.at(-1)!.at), was: list[0]!.was }]));
}

export async function homePage(db: Db, input: Input) {
  const now = today(), from = readDay(input.from, 'to start from') ?? firstDayOf(now), to = readDay(input.to, 'to end on') ?? now;
  if (to < from) throw new Bad('The To date cannot be before the From date.');
  const balances = await driverBalances(db); // first, because it also adds the salaries of finished months
  const [fuel, { trips, trucks }, fastag, tolls, costs, allExpenses, changes] = await Promise.all([fuelPage(db), tripsPage(db), fastagPage(db), idleTolls(db), loadCosts(db), loadExpenses(db), laterChanges(db)]);
  const within = (day: string) => day >= from && day <= to, month = [firstDayOf(now), lastDayOf(now)] as const;
  const salaries = await salariesBetween(db, from, to), wholeSalaries = await salariesBetween(db, ...month);
  const expenses = allExpenses.filter(e => within(e.spent_on) && e.amount).reverse(), ended = trips.filter(t => t.ended_at && within(dayInIndia(t.ended_at))).reverse();

  /** Costs that build up day by day, for one truck. */
  function steady(truckId: number, index: number, pay: typeof salaries, ...dates: readonly [from: string, to: string]) {
    const spread = costs.map(c => ({ ...c, amount: costBetween(c, ...dates) })).filter(c => c.amount);
    const shared = sum(spread.filter(c => c.truck_id === null)), own: Line[] = [
      ...spread.filter(c => c.truck_id === truckId).map((c): Line => ({ kind: 'cost', what: c.name, amount: c.amount })),
      ...pay.filter(s => s.truck_id === truckId).map((s): Line => ({ kind: 'salary', what: s.driver, amount: s.amount }))
    ];
    return { own, shared, total: sum(own) + equalShare(shared, index, trucks.length) };
  }

  const perTruck = trucks.map(({ id, name, idle: idleNow }, index) => {
    const own = ended.filter(t => t.truck_id === id).map(t => ({ ...t, changed: changes.get(t.id) ?? null }));
    const idle = (parts: { truck_id: number; at: string; cost: number }[]) => Math.round(parts.filter(p => p.truck_id === id && within(dayInIndia(p.at))).reduce((total, p) => total + p.cost, 0));
    const idleFuel = idle(fuel.idle), idleToll = idle(tolls), { own: built, shared, total } = steady(id, index, salaries, from, to);
    const whole = shared + sum(expenses.filter(e => e.counts_in === 'other'));
    const lines: Line[] = [
      { kind: 'idle', amount: idleFuel + idleToll, fuel: idleFuel, tolls: idleToll },
      ...expenses.filter(e => e.counts_in === 'truck' && e.truck_id === id).map((e): Line => ({ kind: 'expense', what: e.what, on: e.spent_on, amount: e.amount })),
      ...built, { kind: 'shared', amount: equalShare(whole, index, trucks.length), whole }
    ];
    const trip_profit = own.reduce((all, t) => all + t.profit!, 0), last = trips.find(t => t.truck_id === id);
    return {
      id, name, idle: idleNow, trips: own, trip_profit, lines: lines.filter(l => l.amount || l.whole), profit: trip_profit - sum(lines),
      last: last ? { stage: last.stage, from_place: last.from_place, to_place: last.cancel_place ?? last.to_place, ended_at: last.ended_at } : null,
      salary_missing: balances.drivers.some(d => d.truck_id === id && d.salary_missing),
      // Only for the month so far, which still grows.
      month: from === month[0] && to === now && now < month[1] ? { so_far: total, full: steady(id, index, wholeSalaries, ...month).total } : null
    };
  });

  const statements = (await db.query<Statement>('SELECT covers_from, covers_to FROM statement')).rows;
  const final = to < now && ended.every(t => t.stage !== 'delivered') && coversTrip(startOf(from), startOf(addDays(to, 1)), statements);
  // The app's figures are being compared with the old way of working until its first full month is over.
  const began = trips.length ? dayInIndia(trips.at(-1)!.started_at) : null, full = began && lastDayOf(began === firstDayOf(began) ? began : addDays(lastDayOf(began), 1));
  return {
    from, to, today: now, trucks: perTruck, profit: perTruck.reduce((all, k) => all + k.profit, 0),
    final, estimated: ended.some(t => t.estimated), checking: Boolean(full && now <= full),
    trips_done: ended.filter(t => t.stage !== 'cancelled').length, due: trips.reduce((all, t) => all + (t.stage === 'running' ? 0 : Math.max(0, t.due)), 0),
    to_check: {
      fuel: fuel.found.length + fuel.moving.length + fuel.trucks.filter(k => 'short' in k && k.short).length + fuel.refills.filter(r => r.checks.length).length + fuel.trips.filter(t => t.checks.length).length,
      fastag: fastag.toCheck.length, drivers: balances.nobody.length + balances.drivers.filter(d => d.salary_missing || d.bhatta_missing).length
    }
  };
}
