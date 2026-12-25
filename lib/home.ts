// The Home page: each truck's profit between two dates, and how much waits to be checked.
import { Bad } from './bad.ts';
import { addDays, firstDayOf, lastDayOf } from './cost-rules.js';
import { loadCosts } from './costs.ts';
import type { Db } from './db.ts';
import { driverBalances, salariesBetween } from './drivers.ts';
import { dayInIndia } from './expense-rules.js';
import { loadExpenses } from './expenses.ts';
import { fastagPage, idleTolls } from './fastag.ts';
import { coversTrip, type Statement } from './fastag-rules.ts';
import { fuelPage } from './fuel.ts';
import { readDay, today, type Input } from './read.ts';
import { tripsPage } from './trips.ts';
import { endedWithin, steadyTotal, truckProfit } from './truck-profit.ts';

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
  const [fuel, { trips, trucks }, fastag, tolls, costs, expenses, changes] = await Promise.all([fuelPage(db), tripsPage(db), fastagPage(db), idleTolls(db), loadCosts(db), loadExpenses(db), laterChanges(db)]);
  const dates = { from, to }, month = { from: firstDayOf(now), to: lastDayOf(now) }, salaries = await salariesBetween(db, from, to);
  const ended = endedWithin(trips, dates).reverse(), facts = { trips, costs, salaries, expenses: expenses.toReversed(), idleFuel: fuel.idle, idleTolls: tolls };
  // Only for the month so far, which still grows.
  const growing = from === month.from && to === now && now < month.to ? await salariesBetween(db, month.from, month.to) : null;

  const perTruck = trucks.map(({ id, name, idle }, index) => {
    const place = { id, index, of: trucks.length }, last = trips.find(t => t.truck_id === id);
    return {
      id, name, idle, ...truckProfit(place, facts, dates), trips: ended.filter(t => t.truck_id === id).map(t => ({ ...t, changed: changes.get(t.id) ?? null })),
      last: last ? { stage: last.stage, from_place: last.from_place, to_place: last.cancel_place ?? last.to_place, ended_at: last.ended_at } : null,
      salary_missing: balances.drivers.some(d => d.truck_id === id && d.salary_missing),
      month: growing && { so_far: steadyTotal(place, costs, salaries, dates), full: steadyTotal(place, costs, growing, month) }
    };
  });

  const statements = (await db.query<Statement>('SELECT covers_from, covers_to FROM statement')).rows;
  // A statement begins with its first entry, so one that begins during the first day holds that day.
  const uploaded = coversTrip(startOf(addDays(from, 1)), startOf(addDays(to, 1)), statements);
  const final = to < now && uploaded && ended.every(t => t.stage === 'closed' || (t.stage === 'cancelled' && !t.missing.length));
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
