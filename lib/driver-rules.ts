// Driver balance and salary calculations, in whole paise. No database, network or page code.
import { dayInIndia } from './expense-rules.js';

/** What each kind of line does to the amount owed to the driver. Money sent and freight collected lower it; neither is a cost. */
const SIGN = { salary: 1, bhatta: 1, expense: 1, refill: 1, sent: -1, freight: -1 } as const;
export type Entry = { kind: keyof typeof SIGN; on: string; amount: number };

/** The lines by date, each with what it changes and the amount owed to the driver after it. Below zero, the driver holds the owner's money. */
export function runningBalance<E extends Entry>(entries: E[]) {
  let balance = 0;
  return entries.toSorted((a, b) => a.on.localeCompare(b.on)).map(entry => {
    const change = SIGN[entry.kind] * entry.amount;
    return { ...entry, change, balance: balance += change };
  });
}

const DAY = 86_400_000;
const lastDayOf = (day: string) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).toISOString().slice(0, 10);
const nextDay = (day: string) => new Date(Date.parse(day) + DAY).toISOString().slice(0, 10);

/** The days a driver had each truck, for every month whose last day has come. `history` is each truck the driver was given, oldest first.
 * A day belongs to the truck the driver began it with, so a change on the last day leaves a salary already added alone.
 * The first day goes to the truck the driver ended it with, because a driver may be added before their truck is chosen. */
export function workedMonths(history: { at: string; truck_id: number | null }[], today: string) {
  const months: { on: string; truck_id: number; days: number; of: number }[] = [];
  if (!history[0]) return months;
  const moves = history.map(h => ({ day: dayInIndia(h.at), truck_id: h.truck_id }));
  for (let day = moves[0]!.day, on = lastDayOf(day); on <= today; on = lastDayOf(day)) {
    const days = new Map<number, number>();
    for (; day <= on; day = nextDay(day)) {
      const truck = (moves.findLast(m => m.day < day) ?? moves.findLast(m => m.day === day)!).truck_id;
      if (truck !== null) days.set(truck, (days.get(truck) ?? 0) + 1);
    }
    for (const [truck_id, count] of days) months.push({ on, truck_id, days: count, of: Number(on.slice(8)) });
  }
  return months;
}
export const salaryFor = (monthly: number, { days, of }: { days: number; of: number }) => Math.round(monthly * days / of);
