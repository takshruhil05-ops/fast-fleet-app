// Driver balance and salary calculations, in whole paise. No database, network or page code.
// Plain JavaScript, because the pages use this same file: a figure shown while typing is the figure that is saved.
import { dayInIndia } from './expense-rules.js';

/** What each kind of line does to the amount owed to the driver. Money sent and freight collected lower it; neither is a cost. */
const SIGN = { salary: 1, bhatta: 1, expense: 1, refill: 1, sent: -1, freight: -1 };
/** @typedef {{ kind: keyof typeof SIGN, on: string, amount: number }} Entry */

/** The lines by date, each with what it changes and the amount owed to the driver after it. Below zero, the driver holds the owner's money.
 * @template {Entry} E @param {E[]} entries */
export function runningBalance(entries) {
  let balance = 0;
  return entries.toSorted((a, b) => a.on.localeCompare(b.on)).map(entry => {
    const change = SIGN[entry.kind] * entry.amount;
    return { ...entry, change, balance: balance += change };
  });
}
/** The balance before and after sending an amount. `counted` is what the balance already holds of it, when saved money is being changed.
 * @param {number} balance @param {number} amount @param {number} [counted] */
export const aroundSending = (balance, amount, counted = 0) => ({ before: balance + counted, after: balance + counted + SIGN.sent * amount });

const DAY = 86_400_000;
/** @param {string} day */
const lastDayOf = day => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).toISOString().slice(0, 10);
/** @param {string} day */
const nextDay = day => new Date(Date.parse(day) + DAY).toISOString().slice(0, 10);
/** @param {string} lastDay the last day of a month */
export const daysIn = lastDay => Number(lastDay.slice(8));

/** The days a driver had each truck, for every month whose last day has come. `history` is each truck the driver was given, oldest first.
 * A day belongs to the truck the driver began it with, so a change on the last day leaves a salary already added alone.
 * The first day goes to the truck the driver ended it with, because a driver may be added before their truck is chosen.
 * @param {{ at: string, truck_id: number | null }[]} history @param {string} today */
export function workedMonths(history, today) {
  /** @type {{ on: string, truck_id: number, days: number }[]} */
  const months = [];
  const moves = history.map(h => ({ day: dayInIndia(h.at), truck_id: h.truck_id }));
  if (!moves[0]) return months;
  for (let day = moves[0].day, on = lastDayOf(day); on <= today; on = lastDayOf(day)) {
    /** @type {Map<number, number>} */
    const days = new Map();
    for (; day <= on; day = nextDay(day)) {
      const truck = (moves.findLast(m => m.day < day) ?? moves.findLast(m => m.day === day))?.truck_id ?? null;
      if (truck !== null) days.set(truck, (days.get(truck) ?? 0) + 1);
    }
    for (const [truck_id, count] of days) months.push({ on, truck_id, days: count });
  }
  return months;
}
/** @param {number} monthly @param {{ on: string, days: number }} month */
export const salaryFor = (monthly, { on, days }) => Math.round(monthly * days / daysIn(on));
