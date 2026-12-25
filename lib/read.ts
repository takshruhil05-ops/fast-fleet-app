// Reads what a person typed. Anything wrong is refused with a message they can act on.
import { Bad } from './bad.ts';
import { dayInIndia } from './expense-rules.js';

export type Input = Record<string, unknown>;
export const text = (value: unknown) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
/** Why a saved record is changed. A question about closed trips asks for it as `closedReason`. */
export const readReason = (input: Input) => (text(input.closedReason) || text(input.reason)).slice(0, 300) || null;

export const rupees = (paise: number) => '₹' + (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0 });

/** An amount in rupees, returned in paise, or null when left blank. `what` completes "Enter ...". */
export function readMoney(value: unknown, what: string): number | null {
  const typed = text(value).replace(/^₹ ?|,/g, '');
  if (!typed) return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(typed)) throw new Bad(`Enter ${what} in rupees, such as 32000 or 99.50.`);
  return Math.round(Number(typed) * 100);
}
/** An amount that must be there and be more than zero. */
export function needMoney(value: unknown, what: string) {
  const paise = readMoney(value, what);
  if (!paise) throw new Bad(`Enter ${what}, more than ₹0.`);
  return paise;
}

/** Kilograms, litres, or km for one of them, returned in thousandths, or null when left blank. */
export function readQuantity(value: unknown, what: string) {
  const typed = text(value).replace(/,/g, '');
  if (!typed) return null;
  if (!/^\d{1,4}(\.\d{1,3})?$/.test(typed)) throw new Bad(`Enter ${what} as a number, such as 45 or 45.32.`);
  return Math.round(Number(typed) * 1000);
}
export function readOdometer(input: Input) {
  const typed = text(input.odometer).replace(/,/g, '');
  if (typed && !/^\d{1,7}$/.test(typed)) throw new Bad('Enter the odometer in whole kilometres, or leave it blank.');
  return typed ? Number(typed) : null;
}

/** The id chosen in a list, or null when nothing was chosen. */
export function readId(value: unknown, notFound: string) {
  const typed = text(value);
  if (typed && !/^\d{1,9}$/.test(typed)) throw new Bad(notFound);
  return typed ? Number(typed) : null;
}

const INDIA = 5.5 * 3_600_000, SLOW_CLOCK = 10 * 60_000;
/** The same moment as it reads on a clock in India, 'YYYY-MM-DDTHH:MM'. */
const inIndia = (ms: number) => new Date(ms + INDIA).toISOString().slice(0, 16);
/** Now, in whole minutes, because that is how times are typed. */
export const thisMinute = () => new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString();

/** A past date and time typed in Indian time, returned in UTC, or null when left blank. */
export function readTime(value: unknown, what: string) {
  const typed = text(value);
  if (!typed) return null;
  const at = /^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(typed) ? Date.parse(typed + ':00Z') - INDIA : NaN;
  if (Number.isNaN(at) || inIndia(at) !== typed) throw new Bad(`Enter the date and time ${what}.`);
  if (at > Date.now() + SLOW_CLOCK) throw new Bad(`The time ${what} is in the future.`);
  return new Date(at).toISOString();
}

export const today = () => dayInIndia(Date.now());

/** A date, 'YYYY-MM-DD', or null when left blank. */
export function readDay(value: unknown, what: string, { future = false } = {}) {
  const typed = text(value);
  if (!typed) return null;
  const at = /^20\d\d-\d\d-\d\d$/.test(typed) ? Date.parse(typed + 'T00:00Z') : NaN;
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== typed) throw new Bad(`Enter the date ${what}.`);
  if (!future && typed > today()) throw new Bad(`The date ${what} is in the future.`);
  return typed;
}
