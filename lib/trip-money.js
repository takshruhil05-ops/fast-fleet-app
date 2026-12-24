// Freight and still-due calculations, in whole paise. No database, network or page code.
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

/** @typedef {{ freight: number, fee: number, feeKept: boolean, extras: number, deductions: number, gst: number, tds: number,
 *   received: number, writtenOff: number, costs: number, cancelled: { compensation: number, fee: number } | null }} MoneyFacts */

/** A cancelled load earns compensation instead of its freight, with no tax, and has a platform fee only if one was entered.
 * `result` leaves out fuel, tolls and driver pay, which have records of their own.
 * @param {MoneyFacts} t */
export function tripMoney(t) {
  const earned = (t.cancelled ? t.cancelled.compensation : t.freight) + t.extras - t.deductions;
  const fee = t.cancelled ? t.cancelled.fee : t.fee, tax = t.cancelled ? 0 : t.gst - t.tds;
  return {
    earned, fee,
    due: earned + tax - (t.feeKept ? fee : 0) - t.received - t.writtenOff,
    result: earned - t.writtenOff - fee - t.costs
  };
}

/** The date the money should arrive, or null while it is not known. Dates are 'YYYY-MM-DD'.
 * @param {{ terms: string | null, proofApproved: string | null }} dates */
export function dueDate({ terms, proofApproved }) {
  if (terms || !proofApproved) return terms;
  return new Date(Date.parse(proofApproved) + DAYS_TO_PAY * 86_400_000).toISOString().slice(0, 10);
}
