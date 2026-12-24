// Reads the bank's FASTag statement and matches tolls to trips. Money is in paise. No database, network or page code.
import { Bad } from './bad.ts';

/** 'unclear' is a row with unfamiliar wording. A person says whether it is a toll, a refund, or not a cost. */
export type StatementRow = {
  kind: 'toll' | 'adjustment' | 'top_up' | 'unclear';
  bankId: string; vehicle: string | null; tag: string | null; at: string; plaza: string | null; wording: string; amount: number;
};
/** Moving money from the pool to a tag comes with every toll and is never a cost, so those rows are left out. */
const KINDS: Record<string, StatementRow['kind'] | 'transfer'> = {
  'toll debit': 'toll', 'toll debit adjustment': 'adjustment', 'pool to tag autopay': 'transfer', 'ccavenue recharge to customer pool': 'top_up'
};
const SUMS = ['Credit Pool', 'Debit Pool', 'Credit Tag', 'Debit Tag'] as const;
const COLUMNS = ['Vehicle Number', 'Travel Date Time', 'Processed Date Time', 'Tag ID', 'Activity', 'Plaza Name', 'Unique Transaction ID', ...SUMS] as const;
type Column = typeof COLUMNS[number];

/** Splits a CSV file into rows of cells. A cell in double quotes may hold commas. */
const readCsv = (csv: string) => csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.trim()).map(line =>
  [...`,${line}`.matchAll(/,(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(([, quoted, plain]) => (quoted?.replaceAll('""', '"') ?? plain ?? '').trim()));

function readTime(value: string | null, row: number) {
  if (!value) return null;
  const [, d, m, y, time] = /^(\d\d)-(\d\d)-(\d{4}) (\d\d:\d\d:\d\d)$/.exec(value) ?? [], typed = `${y}-${m}-${d}T${time}`;
  const at = d ? Date.parse(typed + '+05:30') : NaN;
  // A date such as 31 February would otherwise turn into another day.
  if (Number.isNaN(at) || new Date(at + 5.5 * 3_600_000).toISOString().slice(0, 19) !== typed) throw new Bad(`The date in row ${row} of the statement could not be read. Nothing was added.`);
  return new Date(at).toISOString();
}
function readAmount(value: string | null, row: number) {
  const typed = (value ?? '').replaceAll(',', '');
  if (typed && !/^\d{1,8}(\.\d{1,2})?$/.test(typed)) throw new Bad(`An amount in row ${row} of the statement could not be read. Nothing was added.`);
  return Math.round(Number(typed) * 100);
}

/** The rows that matter, and the time from the first to the last entry the bank had processed. Refuses a file that is not whole. */
export function readStatement(csv: string) {
  const [head = [], ...lines] = readCsv(csv);
  if (COLUMNS.some(c => !head.includes(c))) throw new Bad('This is not the FASTag statement. Choose the CSV file downloaded from IDFC FIRSTforward.');
  const cellOf = (line: string[]) => (column: Column) => { const value = line[head.indexOf(column)] ?? ''; return value === 'NA' || value === '' ? null : value; };

  const last = lines.pop(), total = last && cellOf(last);
  if (!total || total('Activity') || total('Unique Transaction ID') || SUMS.every(c => total(c) === null))
    throw new Bad('This statement is cut short: its last row, with the totals, is missing. Download it again.');
  if (!lines.length) throw new Bad('This statement has no entries.');

  const sums = SUMS.map(() => 0), rows: StatementRow[] = [], times: string[] = [];
  lines.forEach((line, i) => {
    const number = i + 2, cell = cellOf(line), amounts = SUMS.map(c => readAmount(cell(c), number)), [topUp, , , toll] = amounts as [number, number, number, number];
    amounts.forEach((amount, c) => { sums[c]! += amount; });
    const bankId = cell('Unique Transaction ID')?.replace(/^'/, ''), processed = readTime(cell('Processed Date Time'), number), at = readTime(cell('Travel Date Time'), number) ?? processed;
    if (!bankId || !at) throw new Bad(`Row ${number} of the statement has no transaction ID or date. Nothing was added.`);
    times.push(processed ?? at);
    const wording = cell('Activity') ?? 'No wording', known = KINDS[wording.toLowerCase()], amount = known === 'top_up' ? topUp : toll;
    if (known === 'transfer') return;
    const row = { bankId, vehicle: cell('Vehicle Number')?.toUpperCase().replace(/[ -]/g, '') ?? null, tag: cell('Tag ID'), at, plaza: cell('Plaza Name'), wording };
    // A known wording without its usual amount is as unfamiliar as a new wording.
    rows.push(known && amount && (known === 'top_up' || row.vehicle && row.tag) ? { ...row, kind: known, amount } : { ...row, kind: 'unclear', amount: Math.max(...amounts) });
  });
  if (SUMS.some((c, i) => readAmount(total(c), lines.length + 2) !== sums[i])) throw new Bad('The rows of this statement do not add up to its own total. Download it again.');
  times.sort();
  return { rows, from: times[0]!, to: times.at(-1)! };
}

/** Why a toll needs a person: it is close to a trip change, or on no trip. */
export type Check = 'change' | 'none';
const NEAR_CHANGE = 30 * 60_000;

/** The trip a truck was on when it passed a toll. `trips` are that truck's. */
export function matchToll(at: string, trips: { id: number; started_at: string; ended_at: string | null }[]): { tripId: number | null; check: Check | null } {
  const tripId = trips.find(t => t.started_at <= at && (!t.ended_at || at < t.ended_at))?.id ?? null;
  const near = trips.some(t => [t.started_at, t.ended_at].some(change => change && Math.abs(Date.parse(change) - Date.parse(at)) <= NEAR_CHANGE));
  return { tripId, check: near ? 'change' : tripId === null ? 'none' : null };
}
