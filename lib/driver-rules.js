// Driver balance and salary calculations, in whole paise. No database, network or page code.
// Plain JavaScript, because the pages use this same file: a figure shown while typing is the figure that is saved.
import { addDays, lastDayOf } from './cost-rules.js';
import { dayInIndia } from './expense-rules.js';

/** What each kind of line does to the amount owed to the driver. Money sent and freight collected lower it; neither is a cost. */
const SIGN = { salary: 1, bhatta: 1, expense: 1, refill: 1, sent: -1, freight: -1 };
/** An 'opening' line says what the balance was as its day began, so it holds everything before it.
 * @typedef {{ kind: keyof typeof SIGN | 'opening', on: string, amount: number }} Entry */

/** The lines by date, each with what it changes and the amount owed to the driver after it. Below zero, the driver holds the owner's money.
 * @template {Entry} E @param {E[]} entries */
export function runningBalance(entries) {
  let balance = 0;
  return entries.toSorted((a, b) => a.on.localeCompare(b.on)).map(entry => {
    const change = entry.kind === 'opening' ? entry.amount - balance : SIGN[entry.kind] * entry.amount;
    return { ...entry, change, balance: balance += change };
  });
}
/** The balance before and after sending an amount. `counted` is what the balance already holds of it, when saved money is being changed.
 * @param {number} balance @param {number} amount @param {number} [counted] */
export const aroundSending = (balance, amount, counted = 0) => ({ before: balance + counted, after: balance + counted + SIGN.sent * amount });

/** The balance before the first of two days and after the last, with the lines between them.
 * @template {Entry & { change: number }} L @param {L[]} lines from `runningBalance` @param {string} from @param {string} to */
export function balanceAround(lines, from, to) {
  const total = (/** @type {L[]} */ rows) => rows.reduce((all, l) => all + l.change, 0), during = lines.filter(l => l.on >= from && l.on <= to), start = total(lines.filter(l => l.on < from));
  return { start, during, end: start + total(during) };
}

/** @param {string} lastDay the last day of a month */
export const daysIn = lastDay => Number(lastDay.slice(8));

/** @typedef {{ at: string, truck_id: number | null }[]} Moves each truck a driver was given, oldest first */
/** The trucks a driver was given, from the day the records begin. What came before earns nothing here.
 * A driver who `wasThere` that day had their first truck from then on, also when it was typed in later that month. When one of the
 * `others` had that truck before them, they were hired later, and earn from the day they got it.
 * @param {Moves} history @param {string | null} start @param {boolean} wasThere @param {Moves[]} [others] @returns {Moves} */
export function sinceStart(history, start, wasThere, others = []) {
  if (!start) return history;
  const at = `${start}T00:00+05:30`, later = history.filter(m => dayInIndia(m.at) >= start), then = history.findLast(m => dayInIndia(m.at) < start)?.truck_id ?? null;
  if (then !== null) return [{ at, truck_id: then }, ...later];
  const first = wasThere ? later.findIndex(m => m.truck_id !== null && dayInIndia(m.at) <= lastDayOf(start)) : -1;
  const given = later[first];
  if (!given) return later;
  const taken = others.some(moves => moves.some((m, i) => { const next = moves[i + 1]; return m.truck_id === given.truck_id && m.at < given.at && (!next || dayInIndia(next.at) >= start); }));
  return taken ? later : [{ at, truck_id: given.truck_id }, ...later.slice(first + 1)];
}
/** The days between two days on which a driver had each truck. Days to come belong to the truck the driver has now.
 * A day belongs to the truck the driver began it with, so a change on the last day leaves a salary already added alone.
 * The first day goes to the truck the driver ended it with, because a driver may be added before their truck is chosen.
 * @param {Moves} history @param {string} from @param {string} to */
export function truckDays(history, from, to) {
  /** @type {Map<number, string[]>} */
  const days = new Map(), moves = history.map(h => ({ day: dayInIndia(h.at), truck_id: h.truck_id }));
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const truck = (moves.findLast(m => m.day < day) ?? moves.findLast(m => m.day === day))?.truck_id ?? null;
    if (truck !== null) days.set(truck, [...days.get(truck) ?? [], day]);
  }
  return days;
}
/** How many days a driver had each truck, for every month whose last day has come. @param {Moves} history @param {string} today */
export function workedMonths(history, today) {
  /** @type {{ on: string, truck_id: number, days: number }[]} */
  const months = [];
  if (!history[0]) return months;
  for (let day = dayInIndia(history[0].at), on = lastDayOf(day); on <= today; day = addDays(on, 1), on = lastDayOf(day))
    for (const [truck_id, days] of truckDays(history, day, on)) months.push({ on, truck_id, days: days.length });
  return months;
}
/** @param {number} monthly @param {{ on: string, days: number }} month */
export const salaryFor = (monthly, { on, days }) => Math.round(monthly * days / daysIn(on));
