// Makes statements in the bank's format from made-up tolls, with a total row that fits.
const HEAD = 'Vehicle Number,Travel Date Time,Processed Date Time,Vehicle Class,Tag ID,Category,Activity,Toll Transaction Mode,Lane direction,Lane no,Plaza ID,Plaza Name,Unique Transaction ID,Transaction description,Credit Pool,Debit Pool,Credit Tag,Debit Tag,Closing Pool Balance,Closing Tag Balance';
type Row = { cells: string[]; sums: [creditPool: number, debitPool: number, creditTag: number, debitTag: number] };
type Toll = { vehicle?: string; tag?: string; at: string; processed?: string; id: string; amount: number; plaza?: string };

function row({ vehicle = 'HR00T0001', tag, at, processed = at, id, plaza = 'Made-up Plaza' }: Omit<Toll, 'amount'>, category: string, activity: string, sums: Row['sums']): Row {
  return { sums, cells: [vehicle, at, processed, '5', tag ?? `TAG${vehicle}`, category, activity, 'NA', 'N', 'L4', '100001', plaza, `'${id}`, 'Made up', ...sums.map(s => s ? s.toFixed(2) : ''), '', ''] };
}
/** A toll, with the transfer from the pool that the bank writes beside each one. */
export const toll = (t: Toll, activity = 'Toll Debit') => [
  row(t, 'Toll', activity, [0, 0, 0, t.amount]), row({ ...t, id: `${t.id}_AUTOPAY` }, 'Pool to Tag', 'Pool to Tag Autopay', [0, t.amount, t.amount, 0])];
export const topUp = (id: string, processed: string, amount: number, activity = 'CCAVENUE Recharge to Customer POOL') => [
  row({ vehicle: 'NA', tag: 'NA', at: 'NA', processed, id, plaza: 'NA' }, 'Recharge', activity, [amount, 0, 0, 0])];
export const refund = (t: Toll) => [row(t, 'Toll', 'Toll Credit Reversal', [0, 0, t.amount, 0])];

export function statement(...parts: Row[][]) {
  const rows = parts.flat(), total = [0, 1, 2, 3].map(i => rows.reduce((sum, r) => sum + r.sums[i]!, 0).toFixed(2));
  return [HEAD, ...rows.map(r => r.cells.map(c => c.includes(',') ? `"${c}"` : c).join(',')), [...Array(14).fill(''), ...total, '', ''].join(',')].join('\n') + '\n';
}
