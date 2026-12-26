// Why cash differs from profit, for the dates chosen on Home.
import { cashReport } from './cash-rules.ts';
import type { Db } from './db.ts';
import { sum } from './expense-rules.js';
import type { PaidBy } from './expenses.ts';
import { poolMoney } from './fastag.ts';
import { gatherHome } from './home.ts';
import type { Input } from './read.ts';
import { TRUCK_BEGINS } from './start-date.ts';

/** The Home page with its records, and the steps from its profit to the cash. */
export async function gatherCash(db: Db, input: Input) {
  const home = await gatherHome(db, input), { page, trips, trucks, balances: { drivers, nobody }, old, costs, expenses, salaries } = home, { from, to } = page;
  const refills = (await db.query<{ filled_at: string; truck_id: number; paid_amount: number; paid_by: PaidBy; before: boolean }>(
    `SELECT filled_at, r.truck_id, paid_amount, paid_by, coalesce(filled_at <= b.at AND b.entered, false) AS before FROM refill r LEFT JOIN ${TRUCK_BEGINS} b ON b.truck_id = r.truck_id WHERE paid_amount > 0 ORDER BY filled_at, r.id`)).rows;
  const idle = page.trucks.flatMap(k => k.lines.filter(l => l.kind === 'idle')), of = (key: 'fuel' | 'tolls') => idle.reduce((all, l) => all + l[key]!, 0);
  const cash = cashReport({
    profit: page.profit, idleFuel: of('fuel'), idleTolls: of('tolls'), salary: sum(salaries), truckCount: trucks.length,
    trips, expenses, costs, refills, old, ...await poolMoney(db), driverLines: [...drivers.flatMap(d => d.lines), ...nobody]
  }, { from, to });
  return { ...home, cash };
}

export async function cashPage(db: Db, input: Input) {
  const { page: { from, to, profit }, cash: { steps, total, moneyIn, moneyOut, held } } = await gatherCash(db, input);
  return { from, to, profit, steps, total, money_in: moneyIn, money_out: moneyOut, held_by_drivers: held };
}
