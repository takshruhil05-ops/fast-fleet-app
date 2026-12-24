// Freight and still-due calculations, in whole paise. No database, network or page code.
export const SOURCES = ['FR8', 'Raaho', 'Transporter'] as const;
export type Source = typeof SOURCES[number];

/** What each load source charges: a share of the freight in thousandths, plus a fixed amount in paise. */
export const FEES: Record<Source, { perThousand: number; fixed: number }> = {
  FR8: { perThousand: 35, fixed: 0 }, Raaho: { perThousand: 0, fixed: 9900 }, Transporter: { perThousand: 0, fixed: 0 }
};
export const platformFee = (source: Source, freight: number) => Math.round(freight * FEES[source].perThousand / 1000) + FEES[source].fixed;

/** With this much or less left on a trip, the owner is asked whether it will ever come. */
export const SMALL_REST = 1000_00;
const DAYS_TO_PAY = 3;

export type MoneyFacts = {
  freight: number; fee: number; feeKept: boolean; extras: number; deductions: number; gst: number; tds: number;
  received: number; writtenOff: number; costs: number;
  /** A cancelled load earns compensation instead of its freight, and has a platform fee only if one was entered. */
  cancelled: { compensation: number; fee: number } | null;
};

/** `result` leaves out fuel, tolls and driver pay, which have records of their own. */
export function tripMoney(t: MoneyFacts) {
  const earned = (t.cancelled ? t.cancelled.compensation : t.freight) + t.extras - t.deductions;
  const fee = t.cancelled ? t.cancelled.fee : t.fee;
  return {
    earned, fee,
    due: earned + t.gst - t.tds - (t.feeKept ? fee : 0) - t.received - t.writtenOff,
    result: earned - t.writtenOff - fee - t.costs
  };
}

/** The date the money should arrive, or null while it is not known. Dates are 'YYYY-MM-DD'. */
export function dueDate({ terms, proofApproved }: { terms: string | null; proofApproved: string | null }) {
  if (terms || !proofApproved) return terms;
  return new Date(Date.parse(proofApproved) + DAYS_TO_PAY * 86_400_000).toISOString().slice(0, 10);
}
