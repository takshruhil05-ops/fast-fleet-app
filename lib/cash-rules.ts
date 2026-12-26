// Why the money added to the bank differs from the profit, in whole paise. No database, network or page code.
// Each line is worked out from its own records, so if the lines do not add up to the bank's money in minus money out, something was counted wrongly.
import { costBetween, paymentsBetween, type Cost } from './cost-rules.js';
import { balanceAround, type Entry } from './driver-rules.js';
import { dayInIndia, leftToPay, sum } from './expense-rules.js';
import type { PaidBy } from './expenses.ts';
import { sayDay } from './fuel-rules.ts';
import { endedWithin, type Dates } from './truck-profit.ts';

type Trip = {
  id: number; truck_id: number; ended_at: string | null; stage: string; earned: number; fee: number; fee_kept: boolean; gst: number; tds: number; written_off: number;
  fuel_cost: number | null; tolls: number; due: number; receipts: { amount: number; received_by: 'bank' | 'driver'; received_on: string }[];
};
type Expense = { id: number; what: string; counts_in: 'trip' | 'truck' | 'other'; trip_id: number | null; truck_id: number | null; amount: number; spent_on: string; payments: { amount: number; paid_by: PaidBy; paid_on: string }[] };
export type CashFacts = {
  /** Of all trucks between the dates, with the parts of it that come from no single record. */
  profit: number; idleFuel: number; idleTolls: number; salary: number;
  /** Without a truck, nobody carries the shared costs, so they are not in the profit. */
  truckCount: number;
  // Everything ever saved, whatever its date.
  trips: Trip[]; expenses: Expense[]; costs: (Cost & { name: string; kind: string; truck_id: number | null; paid_on: string | null })[];
  refills: { filled_at: string; truck_id: number; paid_amount: number; paid_by: PaidBy; /** Already in the truck's starting fuel. */ before?: boolean }[];
  topUps: { at: string; amount: number }[]; tolls: { at: string; cost: number; truck_id: number | null; outside: boolean; /** From before its truck's records began. */ before?: boolean }[];
  /** Freight and bills from before the records began. */
  old?: { kind: 'freight' | 'bill'; name: string; payments: { amount: number; driver_id: number | null; paid_on: string }[] }[];
  driverLines: (Entry & { change: number; driver_id: number | null })[];
};
const LOAN = 'Loan instalment', MONTHLY = 'Monthly cost';
/** Money into or out of the bank. A refund of a cost comes in. */
export type Move = { on: string; kind: 'Freight' | 'Old freight' | 'Old bill' | 'Expense' | 'Refill' | 'FASTag top-up' | 'Money to driver' | typeof LOAN | typeof MONTHLY; amount: number; truck_id: number | null; trip_id?: number; driver_id?: number | null; what?: string };
export type Step = { name: string; amount: number };

/** Every payment into and out of the bank between two days, by date. */
function bankMoves(facts: CashFacts, { from, to }: Dates): Move[] {
  return [
    ...facts.trips.flatMap(t => t.receipts.filter(r => r.received_by === 'bank').map((r): Move => ({ on: r.received_on, kind: 'Freight', amount: r.amount, truck_id: t.truck_id, trip_id: t.id }))),
    ...facts.expenses.flatMap(e => e.payments.filter(p => p.paid_by === 'business').map((p): Move => ({ on: p.paid_on, kind: 'Expense', amount: -p.amount, truck_id: e.truck_id, ...(e.trip_id && { trip_id: e.trip_id }), what: e.what }))),
    ...(facts.old ?? []).flatMap(o => o.payments.filter(p => p.driver_id === null).map((p): Move => ({ on: p.paid_on, kind: o.kind === 'freight' ? 'Old freight' : 'Old bill', amount: o.kind === 'freight' ? p.amount : -p.amount, truck_id: null, what: o.name }))),
    ...facts.refills.filter(r => r.paid_by === 'business').map((r): Move => ({ on: dayInIndia(r.filled_at), kind: 'Refill', amount: -r.paid_amount, truck_id: r.truck_id })),
    ...facts.topUps.map((t): Move => ({ on: dayInIndia(t.at), kind: 'FASTag top-up', amount: -t.amount, truck_id: null })),
    ...facts.driverLines.filter(l => l.kind === 'sent').map((l): Move => ({ on: l.on, kind: 'Money to driver', amount: -l.amount, truck_id: null, driver_id: l.driver_id })),
    ...facts.costs.flatMap(c => paymentsBetween(c, from, to).map((p): Move => ({ on: p.on, kind: c.kind === 'loan' ? LOAN : MONTHLY, amount: -p.amount, truck_id: c.truck_id, what: c.name })))
  ].filter(m => m.amount && m.on >= from && m.on <= to).sort((a, b) => a.on.localeCompare(b.on));
}

/** The steps from the profit to the money added to the bank. A step that changes nothing is left out. */
export function cashReport(facts: CashFacts, dates: Dates) {
  const { from, to } = dates, within = (day: string) => day >= from && day <= to, total = <T>(rows: T[], of: (row: T) => number) => rows.reduce((all, row) => all + of(row), 0);
  const moves = bankMoves(facts, dates), paid = (kind: Move['kind']) => -total(moves.filter(m => m.kind === kind), m => m.amount);

  // A trip counts in the profit by the day it ended, whenever its money came.
  const counted = endedWithin(facts.trips.map(t => ({ ...t, profit: null })), dates), ids = new Set(counted.map(t => t.id)), receipts = counted.flatMap(t => t.receipts);
  const due = total(counted, t => t.due + sum(t.receipts.filter(r => r.received_on > to)));
  const taxed = counted.filter(t => t.stage !== 'cancelled'); // a cancelled load has no tax
  // Also what a driver collected: that is in the driver's balance below, whichever trip it was for.
  const otherFreight = sum(facts.trips.filter(t => !ids.has(t.id)).flatMap(t => t.receipts).filter(r => within(r.received_on)));

  // Also what went through a driver, whose balance below then changes by the same.
  const oldMoney = (kind: 'freight' | 'bill') => sum((facts.old ?? []).filter(o => o.kind === kind).flatMap(o => o.payments).filter(p => within(p.paid_on)));

  const filled = facts.refills.filter(r => within(dayInIndia(r.filled_at))), bought = total(filled.filter(r => !r.before), r => r.paid_amount), fuel = total(counted, t => t.fuel_cost ?? 0) + facts.idleFuel - bought;

  // Topping up moves money into the FASTag balance, and every toll charged takes some out, also one that is not in this profit.
  const charged = facts.tolls.filter(t => within(dayInIndia(t.at))), tolls = (rows: typeof charged) => total(rows, t => t.cost);
  const pool = paid('FASTag top-up') - tolls(charged), own = charged.filter(t => t.truck_id !== null && !t.before);

  // A starting balance is from before the records, so no money moved for it.
  const lines = facts.driverLines.filter(l => within(l.on) && l.kind !== 'opening'), drivers = total(lines, l => l.change);
  const salaryAdded = sum(lines.filter(l => l.kind === 'salary'));

  const counts = (e: Expense) => e.counts_in === 'trip' ? ids.has(e.trip_id!) : within(e.spent_on) && (e.counts_in === 'truck' || facts.truckCount > 0);
  const bills = facts.expenses.filter(counts), others = facts.expenses.filter(e => !counts(e)).flatMap(e => e.payments);
  const unpaid = total(bills, e => leftToPay(e.amount, e.payments.filter(p => p.paid_on <= to)));

  const monthly = facts.costs.filter(c => c.truck_id !== null || facts.truckCount > 0), spread = (loan: boolean) => total(monthly.filter(c => (c.kind === 'loan') === loan), c => costBetween(c, from, to));
  const unknown = sum(facts.expenses.flatMap(e => e.payments).filter(p => p.paid_by === 'unknown' && within(p.paid_on))) + total(facts.refills.filter(r => r.paid_by === 'unknown' && within(dayInIndia(r.filled_at))), r => r.paid_amount);

  const step = (name: string, amount: number, orElse = name): Step => ({ name: amount < 0 ? name : orElse, amount });
  const steps = [
    step(`Freight still due on ${sayDay(to)}`, -due, 'Freight received above what was due'),
    step(`Freight received before ${sayDay(from)}`, -sum(receipts.filter(r => r.received_on < from))),
    step('Freight received for other trips', otherFreight),
    step('Old freight received', oldMoney('freight')),
    step('GST on freight', total(taxed, t => t.gst)),
    step('TDS held back', -total(taxed, t => t.tds)),
    step('Platform fees not kept back', total(counted.filter(t => !t.fee_kept), t => t.fee)),
    step('Fuel bought, not used yet', fuel, 'Fuel used, bought earlier'),
    step('Fuel for trips before the start', -total(filled.filter(r => r.before), r => r.paid_amount)),
    step('FASTag balance went up', -pool, 'FASTag balance went down'),
    step('Tolls of outside vehicles', -tolls(charged.filter(t => t.outside))),
    step('Tolls from unknown tags', -tolls(charged.filter(t => t.truck_id === null && !t.outside))),
    step('Tolls from before the trucks started', -tolls(charged.filter(t => t.before))),
    step('Tolls for other trips and dates', total(counted, t => t.tolls) + facts.idleTolls - tolls(own)),
    step('Drivers are owed less', drivers, 'Drivers are owed more'),
    step('Driver salary for earlier days', facts.salary - salaryAdded, 'Driver salary not added yet'),
    step('Bills not paid yet', unpaid),
    step(`Expenses paid before ${sayDay(from)}`, sum(bills.flatMap(e => e.payments).filter(p => p.paid_on < from))),
    step('Expenses paid for other trips and dates', -sum(others.filter(p => within(p.paid_on)))),
    step('Old bills paid', -oldMoney('bill')),
    step('Not known who paid', unknown),
    step('Loan, paid on other dates', spread(true) - paid(LOAN)),
    step('Insurance and monthly costs, paid on other dates', spread(false) - paid(MONTHLY))
  ].filter(s => s.amount);

  return {
    steps, total: facts.profit + sum(steps), moves,
    /** What drivers hold of the owner's money at the end of the dates. Trips that name no driver count as one more driver. */
    held: total([...Map.groupBy(facts.driverLines, l => l.driver_id).values()], own => Math.max(0, -balanceAround(own, from, to).end)),
    moneyIn: sum(moves.filter(m => m.amount > 0)), moneyOut: -sum(moves.filter(m => m.amount < 0))
  };
}
