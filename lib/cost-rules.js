// Monthly and yearly costs spread over time, in whole paise. No database, network or page code.
// Plain JavaScript, because the pages use this same file: a figure shown while typing is the figure that is saved.
// Days are 'YYYY-MM-DD' in Indian time, and every range includes both its ends.

/** The kinds of monthly and yearly cost. Driver salary is not one of them: it is set for each truck in Settings. */
export const KINDS = {
  insurance: 'Insurance', permit: 'Permit and road tax', certificates: 'Fitness and pollution', loan: 'Loan instalment', plan: 'Fleet Edge plan', refund: 'Insurance refund', other: 'Other'
};
/** @typedef {keyof typeof KINDS} Kind */
/** What a kind usually is: paid every month, or covering a period. @param {Kind} kind @returns {'month' | 'period'} */
export const usualEvery = kind => kind === 'loan' || kind === 'other' ? 'month' : 'period';

/** `amount` is for each month, or for the whole period. A refund is below zero. Only a cost for every month can go on without an end.
 * @typedef {{ every: 'month' | 'period', amount: number, starts_on: string, ends_on: string | null }} Cost */

const DAY = 86_400_000;
/** @param {string} day @param {number} days */
export const addDays = (day, days) => new Date(Date.parse(day) + days * DAY).toISOString().slice(0, 10);
/** @param {string} day */
export const firstDayOf = day => `${day.slice(0, 7)}-01`;
/** @param {string} day */
export const lastDayOf = day => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).toISOString().slice(0, 10);
/** @param {string} day */
const dayOfMonth = day => Number(day.slice(8));
/** @param {string} a @param {string} b */
const earlier = (a, b) => a < b ? a : b;
/** @param {string} a @param {string} b */
const later = (a, b) => a > b ? a : b;

/** How many months a range covers. Each month weighs the same however many days it has, so a year is exactly 12. @param {string} from @param {string} to */
function monthsIn(from, to) {
  let months = 0;
  for (let day = from; day <= to; day = addDays(lastDayOf(day), 1)) {
    const last = lastDayOf(day);
    months += (dayOfMonth(earlier(last, to)) - dayOfMonth(day) + 1) / dayOfMonth(last);
  }
  return months;
}

/** What a cost adds between two days. It builds up day by day, and the parts of any split add up to the whole.
 * @param {Cost} cost @param {string} from @param {string} to */
export function costBetween({ every, amount, starts_on, ends_on }, from, to) {
  const first = every === 'month' ? firstDayOf(starts_on) : starts_on, last = every === 'month' ? ends_on && lastDayOf(ends_on) : ends_on;
  const begin = later(first, from), end = last ? earlier(last, to) : to;
  if (begin > end) return 0;
  if (every === 'period') {
    const whole = monthsIn(first, last ?? to), upTo = (/** @type {string} */ day) => day < first ? 0 : Math.round(amount * monthsIn(first, day) / whole);
    return upTo(end) - upTo(addDays(begin, -1));
  }
  let sum = 0;
  for (let day = begin; day <= end; day = addDays(lastDayOf(day), 1)) {
    const month = lastDayOf(day), upTo = (/** @type {number} */ days) => Math.round(amount * days / dayOfMonth(month));
    sum += upTo(dayOfMonth(earlier(month, end))) - upTo(dayOfMonth(day) - 1);
  }
  return sum;
}

/** When a cost leaves the bank, and how much: a period's in full on one day, a monthly one on the same day of each month. `paid_on` is the first such day, or null when that is the day the cost starts.
 * @param {Cost & { paid_on: string | null }} cost @param {string} from @param {string} to */
export function paymentsBetween({ every, amount, starts_on, ends_on, paid_on }, from, to) {
  const first = paid_on ?? starts_on, /** @type {{ on: string, amount: number }[]} */ payments = [];
  let month = firstDayOf(starts_on), due = firstDayOf(first);
  do {
    const last = lastDayOf(due), on = earlier(`${due.slice(0, 8)}${first.slice(8)}`, last);
    if (on > to) break;
    if (on >= from) payments.push({ on, amount });
    month = addDays(lastDayOf(month), 1); due = addDays(last, 1);
  } while (every === 'month' && (!ends_on || month <= ends_on));
  return payments;
}

/** @param {Cost} cost */
export const perMonth = ({ every, amount, starts_on, ends_on }) => every === 'month' || !ends_on ? amount : Math.round(amount / Math.max(1, monthsIn(starts_on, ends_on)));
/** Whether a cost counts on a day. @param {Cost} cost @param {string} day */
export const countsOn = ({ every, starts_on, ends_on }, day) => every === 'month' ? firstDayOf(starts_on) <= day && (!ends_on || day <= lastDayOf(ends_on)) : starts_on <= day && (!ends_on || day <= ends_on);

/** One truck's equal part of an amount shared by all trucks. The parts add up to the amount. @param {number} total @param {number} index @param {number} trucks */
export const equalShare = (total, index, trucks) => Math.floor(total * (index + 1) / trucks) - Math.floor(total * index / trucks);

/** What a truck spent of its own, and its equal part of what all trucks share.
 * @template {{ counts_in: string, truck_id: number | null, amount: number }} E
 * @param {E[]} expenses @param {number} truckId @param {number} index @param {number} trucks */
export const truckSpending = (expenses, truckId, index, trucks) => ({
  own: expenses.filter(e => e.counts_in === 'truck' && e.truck_id === truckId),
  shared: equalShare(expenses.filter(e => e.counts_in === 'other').reduce((sum, e) => sum + e.amount, 0), index, trucks)
});

/** The part of an amount earned over `days` that falls between two days. @param {number} amount @param {string[]} days in order @param {string} from @param {string} to */
export function monthShare(amount, days, from, to) {
  const upTo = (/** @type {number} */ count) => days.length ? Math.round(amount * count / days.length) : 0;
  return upTo(days.filter(d => d <= to).length) - upTo(days.filter(d => d < from).length);
}
