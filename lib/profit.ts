// The profit saved on closed trips, so that a trip's history keeps every earlier figure.
import type { Queryable } from './db.ts';
import type { Save } from './records.ts';
import { tripMoney, type Source } from './trip-money.js';

/** The columns of a trip that decide its money. */
export type MoneyRow = {
  source: Source; freight: number; platform_fee: number; fee_kept: boolean; gst: number; tds: number; written_off: number;
  cancel_place: string | null; compensation: number; cancel_fee: number; fuel_cost: number | null; tolls: number; bhatta: number | null;
};
/** Amounts from a trip's other records, added up. */
type Sums = { extras: number; deductions: number; received: number; costs: number };

export const moneyOf = (t: MoneyRow, sums: Sums) => tripMoney({
  ...sums, freight: t.freight, fee: t.platform_fee, feeKept: t.fee_kept, gst: t.gst, tds: t.tds, writtenOff: t.written_off,
  fuel: t.fuel_cost, tolls: t.tolls, bhatta: t.bhatta, cancelled: t.cancel_place === null ? null : { compensation: t.compensation, fee: t.cancel_fee }
});

/** Works out every closed trip's profit again and saves what changed. `transact` calls it once, after everything else is saved. */
export async function updateProfits(tx: Queryable, save: Save, cause: string) {
  const closed = (await tx.query<MoneyRow & Sums & { id: number; profit: number }>(
    `SELECT t.*, 0 AS received,
       (SELECT coalesce(sum(amount), 0)::int FROM trip_line WHERE trip_id = t.id AND kind = 'extra') AS extras,
       (SELECT coalesce(sum(amount), 0)::int FROM trip_line WHERE trip_id = t.id AND kind = 'deduction') AS deductions,
       (SELECT coalesce(sum(amount), 0)::int FROM expense WHERE trip_id = t.id AND counts_in = 'trip') AS costs
     FROM trip t WHERE closed_at IS NOT NULL ORDER BY id`)).rows;
  for (const { extras, deductions, received, costs, ...t } of closed) {
    const { profit } = moneyOf(t, { extras, deductions, received, costs });
    if (profit !== t.profit) await save({ record: 'trip', id: t.id, values: { profit }, reason: `Profit was worked out again. ${cause}` });
  }
}
