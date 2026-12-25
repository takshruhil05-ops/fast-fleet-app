// Each truck's profit between two dates. No database, network or page code.
import { costBetween, equalShare, type Cost } from './cost-rules.js';
import { dayInIndia, sum } from './expense-rules.js';

/** One thing that lowers a truck's profit, apart from its trips. `shared` is one truck's part of `split`. */
export type Line = { kind: 'idle' | 'expense' | 'cost' | 'salary' | 'shared'; amount: number; what?: string; on?: string; fuel?: number; tolls?: number; split?: number };
export type Dates = { from: string; to: string };
/** Fuel or a toll outside a truck's trips. */
export type IdleCost = { truck_id: number; at: string; cost: number };
export type Salary = { truck_id: number; driver: string; amount: number };
type SpreadCost = Cost & { truck_id: number | null; name: string };
type Expense = { what: string; counts_in: 'trip' | 'truck' | 'other'; truck_id: number | null; amount: number; spent_on: string };
type Trip = { truck_id: number; ended_at: string | null; profit: number | null };

/** A trip counts in full on the day it ended. */
export const endedWithin = <T extends Trip>(trips: T[], { from, to }: Dates) => trips.filter(t => t.ended_at && dayInIndia(t.ended_at) >= from && dayInIndia(t.ended_at) <= to);

/** What builds up day by day for one truck: its own costs and salaries, and all of the costs that every truck shares. */
function steadyCosts(truckId: number, costs: SpreadCost[], salaries: Salary[], { from, to }: Dates) {
  const spread = costs.map(c => ({ ...c, amount: costBetween(c, from, to) })).filter(c => c.amount);
  const lines: Line[] = [
    ...spread.filter(c => c.truck_id === truckId).map((c): Line => ({ kind: 'cost', what: c.name, amount: c.amount })),
    ...salaries.filter(s => s.truck_id === truckId).map((s): Line => ({ kind: 'salary', what: s.driver, amount: s.amount }))
  ];
  return { lines, shared: sum(spread.filter(c => c.truck_id === null)) };
}
/** Every cost that builds up day by day for one truck, with its share, in one figure. `index` is its place among the trucks. */
export function steadyTotal(truck: { id: number; index: number; of: number }, costs: SpreadCost[], salaries: Salary[], dates: Dates) {
  const { lines, shared } = steadyCosts(truck.id, costs, salaries, dates);
  return sum(lines) + equalShare(shared, truck.index, truck.of);
}

type Facts = { trips: Trip[]; costs: SpreadCost[]; salaries: Salary[]; expenses: Expense[]; idleFuel: IdleCost[]; idleTolls: IdleCost[] };
/** One truck's profit and every line that lowers it. `salaries` are already those of the dates. */
export function truckProfit(truck: { id: number; index: number; of: number }, facts: Facts, dates: Dates) {
  const within = (day: string) => day >= dates.from && day <= dates.to, spent = facts.expenses.filter(e => within(e.spent_on));
  const idle = (parts: IdleCost[]) => Math.round(parts.filter(p => p.truck_id === truck.id && within(dayInIndia(p.at))).reduce((total, p) => total + p.cost, 0));
  const fuel = idle(facts.idleFuel), tolls = idle(facts.idleTolls), steady = steadyCosts(truck.id, facts.costs, facts.salaries, dates);
  const split = steady.shared + sum(spent.filter(e => e.counts_in === 'other'));
  const lines: Line[] = [
    { kind: 'idle' as const, amount: fuel + tolls, fuel, tolls },
    ...spent.filter(e => e.counts_in === 'truck' && e.truck_id === truck.id).map((e): Line => ({ kind: 'expense', what: e.what, on: e.spent_on, amount: e.amount })),
    ...steady.lines, { kind: 'shared' as const, amount: equalShare(split, truck.index, truck.of), split }
  ].filter(l => l.amount);
  const trip_profit = endedWithin(facts.trips.filter(t => t.truck_id === truck.id), dates).reduce((total, t) => total + t.profit!, 0);
  return { trip_profit, lines, profit: trip_profit - sum(lines) };
}
