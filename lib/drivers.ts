// What is owed to each driver: salaries, money sent to them, and the balance with every line that makes it up.
import { Ask, Bad } from './bad.ts';
import type { Db, Queryable } from './db.ts';
import { firstDayOf, lastDayOf, monthShare } from './cost-rules.js';
import { runningBalance, salaryFor, sinceStart, truckDays, workedMonths, type Entry } from './driver-rules.js';
import type { Person } from './people.ts';
import { needMoney, readDay, readId, readMoney, readReason, rupees, today, type Input } from './read.ts';
import { transact, type Save } from './records.ts';
import { startDay } from './start-date.ts';

type Line = Entry & {
  /** For a salary: how many days of the month it is for. */
  days: number | null;
  /** Of the record the line comes from; for something the driver paid for, the expense. */
  id: number;
  /** It is money from before the records began, and `id` is that of the old freight or bill. */
  old: boolean;
  driver_id: number | null; trip_id: number | null; truck: string | null; route: string | null; what: string | null;
};

/** Each truck every driver was given since the records began, oldest first. */
async function driverMoves(q: Queryable) {
  const start = await startDay(q), there = new Set((await q.query<{ driver_id: number }>('SELECT driver_id FROM driver_opening')).rows.map(d => d.driver_id));
  const all = Map.groupBy((await q.query<{ driver_id: number; at: string; truck_id: number | null }>(
    `SELECT record_id AS driver_id, at, (new_values->>'truck_id')::int AS truck_id FROM change WHERE record = 'driver' AND new_values ? 'truck_id' ORDER BY id`)).rows, m => m.driver_id);
  return new Map([...all].map(([id, history]) => [id, sinceStart(history, start, there.has(id), [...all].filter(([other]) => other !== id).map(([, moves]) => moves))]));
}

/** Adds the salary of every month that has ended and has none yet. It gives the same result whenever it runs, so it runs before anything reads a balance,
 * and before Settings change, so that a finished month keeps the salary it had. A truck without a salary waits until one is entered. */
export async function addSalaries(tx: Queryable, save: Save) {
  const salaries = new Map((await tx.query<{ id: number; salary: number }>('SELECT id, salary FROM truck WHERE salary IS NOT NULL')).rows.map(t => [t.id, t.salary]));
  const key = (s: { driver_id: number; truck_id: number; earned_on: string }) => `${s.driver_id} ${s.truck_id} ${s.earned_on}`;
  const saved = (await tx.query<{ driver_id: number; truck_id: number; earned_on: string; days: number | null }>('SELECT driver_id, truck_id, earned_on, days FROM salary')).rows, added = new Set(saved.map(key));
  const sumDays = (rows: { days: number | null }[]) => rows.reduce((sum, r) => sum + (r.days ?? 0), 0);
  for (const [driver_id, history] of await driverMoves(tx)) {
    const months = workedMonths(history, today());
    for (const month of months) {
      const values = { driver_id, truck_id: month.truck_id, earned_on: month.on, days: month.days }, monthly = salaries.get(month.truck_id);
      if (monthly === undefined || added.has(key(values))) continue;
      // The truck of a driver's first day can still be corrected after that day's salary was added. No day is paid twice.
      const paid = saved.filter(s => s.driver_id === driver_id && s.earned_on === month.on);
      if (sumDays(paid) + month.days <= sumDays(months.filter(m => m.on === month.on))) await save({ record: 'salary', values: { ...values, amount: salaryFor(monthly, month) } });
    }
  }
}

/** A driver given a starting balance was there from the start date. When the salary of that month was already added for fewer days, it is
 * worked out again, unless the amount is no longer what the settings give: then a person changed it. */
export async function fillFirstMonth(tx: Queryable, save: Save, driverId: number) {
  const start = await startDay(tx), on = start && lastDayOf(start), months = workedMonths((await driverMoves(tx)).get(driverId) ?? [], today()).filter(m => m.on === on);
  const saved = (await tx.query<{ id: number; truck_id: number; days: number | null; amount: number; monthly: number | null }>(
    'SELECT s.id, s.truck_id, s.days, s.amount, k.salary AS monthly FROM salary s JOIN truck k ON k.id = s.truck_id WHERE s.driver_id = $1 AND s.earned_on = $2', [driverId, on])).rows;
  for (const month of months) {
    const old = saved.find(s => s.truck_id === month.truck_id);
    if (!old || old.monthly === null || old.days === null || old.days === month.days || old.amount !== salaryFor(old.monthly, { on: month.on, days: old.days })) continue;
    await save({ record: 'salary', id: old.id, values: { days: month.days, amount: salaryFor(old.monthly, month) }, reason: 'The driver was there from the start date' });
  }
}

/** Salaries from before the start are in the drivers' starting balances. They stay saved, in case the start moves back. */
const SALARY = "(SELECT * FROM salary WHERE earned_on >= coalesce((SELECT starts_on FROM opening), '-infinity')) s";

/** What each truck's salaries come to between two days, building up day by day. A month that has not ended yet has no saved salary, so it goes by the settings.
 * `driverBalances` must have run, so that finished months are saved. */
export async function salariesBetween(q: Queryable, from: string, to: string) {
  const moves = await driverMoves(q), names = new Map((await q.query<{ id: number; name: string }>('SELECT id, name FROM driver')).rows.map(d => [d.id, d.name]));
  const saved = (await q.query<{ driver_id: number; truck_id: number; earned_on: string; amount: number }>(`SELECT driver_id, truck_id, earned_on, amount FROM ${SALARY} WHERE earned_on >= $1 ORDER BY id`, [from])).rows;
  const now = today(), end = lastDayOf(now), rows = saved.map(s => ({ ...s, days: truckDays(moves.get(s.driver_id) ?? [], firstDayOf(s.earned_on), s.earned_on).get(s.truck_id) ?? [s.earned_on] }));
  if (now < end) {
    const monthly = new Map((await q.query<{ id: number; salary: number }>('SELECT id, salary FROM truck WHERE salary IS NOT NULL')).rows.map(t => [t.id, t.salary]));
    for (const [driver_id, history] of moves) for (const [truck_id, days] of truckDays(history, firstDayOf(now), end))
      if (monthly.has(truck_id)) rows.push({ driver_id, truck_id, earned_on: end, amount: salaryFor(monthly.get(truck_id)!, { on: end, days: days.length }), days });
  }
  const sums = new Map<string, { truck_id: number; driver: string; amount: number }>();
  for (const { driver_id, truck_id, amount, days } of rows) {
    const key = `${truck_id} ${driver_id}`, sum = sums.get(key) ?? { truck_id, driver: names.get(driver_id)!, amount: 0 };
    sum.amount += monthShare(amount, days, from, to);
    sums.set(key, sum);
  }
  return [...sums.values()].filter(s => s.amount);
}

export const driverBalances = (db: Db) => transact(db, null, 'automatic', async (tx, save) => {
  await addSalaries(tx, save);
  const lines = Map.groupBy((await tx.query<Line>(
    `SELECT l.*, l.place = 7 AS old, k.name AS truck, t.from_place || ' to ' || t.to_place AS route FROM (
       SELECT 0 AS place, 'opening' AS kind, id, driver_id, as_of AS "on", owed AS amount, NULL::int AS truck_id, NULL::int AS trip_id, NULL AS what, NULL::int AS days FROM driver_opening
       UNION ALL SELECT 1, 'salary', id, driver_id, earned_on, amount, truck_id, NULL, NULL, days FROM ${SALARY}
       UNION ALL SELECT 2, 'bhatta', id, driver_id, (ended_at AT TIME ZONE 'Asia/Kolkata')::date, bhatta, truck_id, id, NULL, NULL FROM trip WHERE ended_at IS NOT NULL AND bhatta > 0
       UNION ALL SELECT 3, 'expense', e.id, p.driver_id, p.paid_on, p.amount, e.truck_id, e.trip_id, e.what, NULL FROM payment p JOIN expense e ON e.id = p.expense_id WHERE p.paid_by = 'driver' AND p.amount > 0
       UNION ALL SELECT 4, 'refill', id, driver_id, (filled_at AT TIME ZONE 'Asia/Kolkata')::date, paid_amount, truck_id, NULL, NULL, NULL FROM refill WHERE paid_by = 'driver' AND paid_amount > 0
       UNION ALL SELECT 5, 'sent', id, driver_id, sent_on, amount, NULL, NULL, NULL, NULL FROM driver_money WHERE amount > 0
       UNION ALL SELECT 6, 'freight', r.id, t.driver_id, r.received_on, r.amount, t.truck_id, t.id, NULL, NULL FROM freight_receipt r JOIN trip t ON t.id = r.trip_id WHERE r.received_by = 'driver' AND r.amount > 0
       UNION ALL SELECT 7, CASE m.kind WHEN 'freight' THEN 'freight' ELSE 'expense' END, m.id, p.driver_id, p.paid_on, p.amount, NULL, NULL, 'Old ' || m.kind || ': ' || coalesce(m.what, m.source), NULL FROM old_payment p JOIN old_money m ON m.id = p.old_money_id WHERE p.driver_id IS NOT NULL
     ) l LEFT JOIN trip t ON t.id = l.trip_id LEFT JOIN truck k ON k.id = coalesce(l.truck_id, t.truck_id) ORDER BY l."on", l.place, l.id`)).rows, l => l.driver_id);
  const drivers = (await tx.query<{ id: number; name: string; truck_id: number | null; truck: string | null; salary_missing: boolean; bhatta_missing: number }>(
    `SELECT d.id, d.name, d.truck_id, k.name AS truck, k.id IS NOT NULL AND k.salary IS NULL AS salary_missing,
       (SELECT count(*)::int FROM trip t WHERE t.driver_id = d.id AND t.ended_at IS NOT NULL AND t.cancel_place IS NULL AND t.bhatta IS NULL) AS bhatta_missing
     FROM driver d LEFT JOIN truck k ON k.id = d.truck_id ORDER BY d.truck_id NULLS LAST, d.name, d.id`)).rows;
  return {
    drivers: drivers.map(d => { const own = runningBalance(lines.get(d.id) ?? []); return { ...d, lines: own, balance: own.at(-1)?.balance ?? 0 }; }),
    // From trips that name no driver.
    nobody: runningBalance(lines.get(null) ?? [])
  };
});

export const saveDriverMoney = (db: Db, person: Person, input: Input, id?: number) => transact(db, person, input, async (tx, save) => {
  const driver_id = readId(input.driverId, 'That driver was not found.');
  if (!driver_id) throw new Bad('Choose the driver.');
  const amount = needMoney(input.amount, 'the amount sent');
  const old = (await tx.query<{ driver_id: number; amount: number; sent_on: string }>('SELECT driver_id, amount, sent_on FROM driver_money WHERE id = $1', [id])).rows[0];
  const sent_on = readDay(input.sentOn, 'the money was sent') ?? old?.sent_on ?? today(), values = { driver_id, amount, sent_on };
  const unchanged = old && old.driver_id === driver_id && old.amount === amount && old.sent_on === sent_on;
  if (amount && !unchanged && input.notSame !== true
    && (await tx.query('SELECT 1 FROM driver_money WHERE driver_id = $1 AND amount = $2 AND sent_on = $3 AND id IS DISTINCT FROM $4', [driver_id, amount, sent_on, id ?? null])).rows.length)
    throw new Ask(`${rupees(amount)} on this date is already saved for this driver. Is this the same one?`, 'notSame', ['Yes, do not add', 'No, add it']);
  return save({ record: 'driver_money', id, values, reason: readReason(input) });
});

export const changeSalary = (db: Db, person: Person, id: number, input: Input) => transact(db, person, input, async (_tx, save) => {
  const amount = readMoney(input.amount, 'the salary');
  if (amount === null) throw new Bad('Enter the salary. Use 0 if there was none.');
  return save({ record: 'salary', id, values: { amount }, reason: readReason(input) });
});
