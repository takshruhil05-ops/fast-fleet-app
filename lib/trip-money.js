// Freight, still-due and profit calculations, in whole paise. No database, network or page code.
// Plain JavaScript, because the pages use this same file: a figure shown while typing is the figure that is saved.
/** @typedef {'FR8' | 'Raaho' | 'Transporter'} Source */
/** @type {Source[]} */
export const SOURCES = ['FR8', 'Raaho', 'Transporter'];

/** What each load source charges: a share of the freight in thousandths, plus a fixed amount in paise.
 * @type {Record<Source, { perThousand: number; fixed: number }>} */
const FEES = {
  FR8: { perThousand: 35, fixed: 0 }, Raaho: { perThousand: 0, fixed: 9900 }, Transporter: { perThousand: 0, fixed: 0 }
};
/** @param {Source} source @param {number} freight */
export const platformFee = (source, freight) => Math.round(freight * FEES[source].perThousand / 1000) + FEES[source].fixed;

/** With this much or less left on a trip, the owner is asked whether it will ever come. */
export const SMALL_REST = 1000_00;
const DAYS_TO_PAY = 3;

/** `costs` are the trip's own expenses, with its diary total. Fuel and driver pay (bhatta) are null while nobody knows them.
 * @typedef {{ freight: number, fee: number, feeKept: boolean, extras: number, deductions: number, gst: number, tds: number,
 *   received: number, writtenOff: number, costs: number, fuel: number | null, tolls: number, bhatta: number | null,
 *   cancelled: { compensation: number, fee: number } | null }} MoneyFacts */

/** A cancelled load earns compensation instead of its freight, with no tax, and has a platform fee only if one was entered.
 * An amount nobody knows is left out of `spent` and `profit`, never guessed: `stillMissing` names it.
 * @param {MoneyFacts} t */
export function tripMoney(t) {
  const earned = (t.cancelled ? t.cancelled.compensation : t.freight) + t.extras - t.deductions;
  const fee = t.cancelled ? t.cancelled.fee : t.fee, tax = t.cancelled ? 0 : t.gst - t.tds;
  const spent = fee + (t.fuel ?? 0) + t.tolls + t.costs + (t.bhatta ?? 0);
  return {
    earned, fee, spent,
    due: earned + tax - (t.feeKept ? fee : 0) - t.received - t.writtenOff,
    profit: earned - t.writtenOff - spent
  };
}

const DAYS_FOR_TOLLS = 2;
/** Tolls of a trip can still arrive until this moment. @param {string} endedAt */
export const tollsUntil = endedAt => new Date(Date.parse(endedAt) + DAYS_FOR_TOLLS * 86_400_000).toISOString();

/** What a trip can still wait for, in words. */
export const MISSING = {
  diary: 'Diary total not entered', wait: 'Late tolls can still come', tolls: 'FASTag statement not uploaded for the whole trip',
  fuel: 'Fuel used not known', bhatta: 'Driver bhatta not entered', freight: 'Freight not fully received',
  review: 'Something to check on Home'
};
/** Everything that keeps an ended trip from being closed. A cancelled trip is never closed, and may have had no diary or driver pay.
 * `covered`: the uploaded statements cover the trip and the days for late tolls. `toReview`: something on Needs review keeps it open.
 * @param {{ cancelled: boolean, endedAt: string, now: string, covered: boolean, diary: boolean, bhatta: number | null, fuelState: string | null, due: number, toReview?: boolean }} t
 * @returns {(keyof typeof MISSING)[]} */
export function stillMissing(t) {
  /** @type {[keyof typeof MISSING, boolean][]} */
  const checks = [
    ['diary', !t.cancelled && !t.diary], ['wait', t.now < tollsUntil(t.endedAt)], ['tolls', t.now >= tollsUntil(t.endedAt) && !t.covered],
    ['fuel', t.fuelState !== 'real' && t.fuelState !== 'estimated'], ['bhatta', !t.cancelled && t.bhatta === null], ['freight', !t.cancelled && t.due > 0], ['review', Boolean(t.toReview)]
  ];
  return checks.filter(([, missing]) => missing).map(([name]) => name);
}
/** The fuel figure may still change, even after the trip is closed. @param {string | null} fuelState */
export const isEstimated = fuelState => fuelState === 'estimated';

/** The date the money should arrive, or null while it is not known. Dates are 'YYYY-MM-DD'.
 * @param {{ terms: string | null, proofApproved: string | null }} dates */
export function dueDate({ terms, proofApproved }) {
  if (terms || !proofApproved) return terms;
  return new Date(Date.parse(proofApproved) + DAYS_TO_PAY * 86_400_000).toISOString().slice(0, 10);
}
