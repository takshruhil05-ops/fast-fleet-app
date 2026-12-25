// Expense and bill calculations, in whole paise. No database, network or page code.
// Plain JavaScript, because the pages use this same file: a figure shown while typing is the figure that is saved.

/** @param {{ amount: number }[]} rows */
export const sum = rows => rows.reduce((total, row) => total + row.amount, 0);

/** The full bill is the cost; each part paid only lowers what is left. @param {number} bill @param {{ amount: number }[]} payments */
export const leftToPay = (bill, payments) => bill - sum(payments);

/** What is left without one of the payments: the most that payment can be changed to. @param {number} bill @param {{ id: number, amount: number }[]} payments @param {number | undefined} id */
export const leftWithout = (bill, payments, id) => leftToPay(bill, payments.filter(p => p.id !== id));

const INDIA = 5.5 * 3_600_000;
/** The date in India at a moment, 'YYYY-MM-DD'. @param {string | number} moment */
export const dayInIndia = moment => new Date(new Date(moment).getTime() + INDIA).toISOString().slice(0, 10);

/** Whole days in India from a date or moment until today. @param {string} at */
export const daysSince = at => Math.round((Date.parse(dayInIndia(Date.now())) - Date.parse(at.length > 10 ? dayInIndia(at) : at)) / 86_400_000);

/** The trip a truck was on that day. A day shared by two trips goes to the later one.
 * @template {{ truck_id: number, started_at: string, ended_at: string | null }} T
 * @param {T[]} trips @param {number} truckId @param {string} day */
export const tripOn = (trips, truckId, day) => trips
  .filter(t => t.truck_id === truckId && dayInIndia(t.started_at) <= day && (!t.ended_at || day <= dayInIndia(t.ended_at)))
  .sort((a, b) => b.started_at.localeCompare(a.started_at))[0];

/** When a forgotten trip began: at the end of the truck's trip before it, or of idle time after that. Null when that cannot be known, as when the truck was idle until some time during the trip.
 * @param {{ truck_id: number, ended_at: string | null }[]} trips @param {{ truck_id: number, started_at: string, ended_at: string | null }[]} idle @param {number} truckId @param {string} end when it was unloaded */
export function beganBefore(trips, idle, truckId, end) {
  const last = trips.flatMap(t => t.truck_id === truckId && t.ended_at && t.ended_at <= end ? [t.ended_at] : []).sort().at(-1) ?? null;
  const since = idle.filter(i => i.truck_id === truckId && i.started_at < end && (!last || !i.ended_at || i.ended_at > last));
  if (since.some(i => !i.ended_at || i.ended_at > end)) return null;
  return [last, ...since.map(i => i.ended_at)].filter(at => at !== null).sort().at(-1) ?? null;
}

/** @typedef {'trip' | 'truck' | 'other'} CountsIn whose profit an expense lowers; 'other' belongs to the whole business */
/** Expenses in their three groups, the trip ones by trip and the truck ones by truck. Everything stays in the order it came in.
 * @template {{ counts_in: CountsIn, trip_id: number | null, truck_id: number | null, amount: number }} E
 * @param {E[]} expenses */
export function groupExpenses(expenses) {
  /** @param {CountsIn} group */
  const of = group => expenses.filter(e => e.counts_in === group);
  /** @param {E[]} list @param {'trip_id' | 'truck_id'} key */
  const by = (list, key) => [...Map.groupBy(list, e => e[key])].map(([id, items]) => ({ id, items, total: sum(items) }));
  const trip = of('trip'), truck = of('truck'), other = of('other');
  return { trip: { total: sum(trip), parts: by(trip, 'trip_id') }, truck: { total: sum(truck), parts: by(truck, 'truck_id') }, other: { total: sum(other), items: other } };
}
