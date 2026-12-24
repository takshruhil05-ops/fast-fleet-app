// Expense, bill and diary calculations, in whole paise. No database, network or page code.
// Plain JavaScript, because the pages use this same file: a figure shown while typing is the figure that is saved.

/** @param {{ amount: number }[]} rows */
export const sum = rows => rows.reduce((total, row) => total + row.amount, 0);

/** The full bill is the cost; each part paid only lowers what is left. @param {number} bill @param {{ amount: number }[]} payments */
export const leftToPay = (bill, payments) => bill - sum(payments);

/** What is left without one of the payments: the most that payment can be changed to. @param {number} bill @param {{ id: number, amount: number }[]} payments @param {number | undefined} id */
export const leftWithout = (bill, payments, id) => leftToPay(bill, payments.filter(p => p.id !== id));

/** Where a diary line ends up. Only 'trip' and 'truck' are expenses.
 * @typedef {'trip' | 'truck' | 'fuel' | 'freight' | 'owner'} GoesTo */

/** The app's own totals for a diary page, and how far the driver's written total is from them. Drivers total their expenses only.
 * @param {{ goesTo: GoesTo, amount: number }[]} lines @param {number | null} written */
export function diaryTotals(lines, written) {
  /** @param {GoesTo[]} places */
  const of = (...places) => sum(lines.filter(l => places.includes(l.goesTo)));
  const total = of('trip', 'truck');
  return { trip: of('trip'), truck: of('truck'), fuel: of('fuel'), received: of('freight', 'owner'), total, difference: written === null ? 0 : written - total };
}

const INDIA = 5.5 * 3_600_000;
/** The date in India at a moment, 'YYYY-MM-DD'. @param {string | number} moment */
export const dayInIndia = moment => new Date(new Date(moment).getTime() + INDIA).toISOString().slice(0, 10);

/** The trip a truck was on that day. A day shared by two trips goes to the later one.
 * @template {{ truck_id: number, started_at: string, ended_at: string | null }} T
 * @param {T[]} trips @param {number} truckId @param {string} day */
export const tripOn = (trips, truckId, day) => trips
  .filter(t => t.truck_id === truckId && dayInIndia(t.started_at) <= day && (!t.ended_at || day <= dayInIndia(t.ended_at)))
  .sort((a, b) => b.started_at.localeCompare(a.started_at))[0];
