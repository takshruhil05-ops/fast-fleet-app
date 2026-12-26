// Reads the bank's FASTag statement and matches tolls to trips. Money is in paise. No database, network or page code.
import { Bad } from './bad.ts';
import { USUAL } from './limit-rules.js';
import { tollsUntil } from './trip-money.js';

/** 'unclear' is a row with unfamiliar wording. A person says whether it is a toll, a refund, or not a cost. */
export type StatementRow = {
  kind: 'toll' | 'adjustment' | 'top_up' | 'unclear';
  bankId: string; vehicle: string | null; tag: string | null; at: string; /** When the bank took the money. */ processed: string; plaza: string | null; wording: string; amount: number;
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
  if (COLUMNS.some(c => !head.includes(c))) throw new Bad('This is not the FASTag statement. Choose the CSV from IDFC FIRSTforward.');
  const cellOf = (line: string[]) => (column: Column) => { const value = line[head.indexOf(column)] ?? ''; return value === 'NA' || value === '' ? null : value; };

  const last = lines.pop(), total = last && cellOf(last);
  if (!total || total('Activity') || total('Unique Transaction ID') || SUMS.every(c => total(c) === null))
    throw new Bad('This statement is cut short. Download it again.');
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
    const row = { bankId, vehicle: cell('Vehicle Number')?.toUpperCase().replace(/[ -]/g, '') ?? null, tag: cell('Tag ID'), at, processed: processed ?? at, plaza: cell('Plaza Name'), wording };
    // A known wording without its usual amount is as unfamiliar as a new wording.
    rows.push(known && amount && (known === 'top_up' || row.vehicle && row.tag) ? { ...row, kind: known, amount } : { ...row, kind: 'unclear', amount: Math.max(...amounts) });
  });
  if (SUMS.some((c, i) => readAmount(total(c), lines.length + 2) !== sums[i])) throw new Bad('The amounts do not add up. Download it again.');
  times.sort();
  return { rows, from: times[0]!, to: times.at(-1)! };
}

export type TollKind = 'toll' | 'adjustment' | 'refund' | 'unclear' | 'ignored';
/** What a row does to costs. An unfamiliar row counts for nothing until someone says what it is. */
export const COST_SIGN: Record<TollKind, 1 | -1 | 0> = { toll: 1, adjustment: 1, refund: -1, unclear: 0, ignored: 0 };

/** What is left in FASTag: the balance at the start, with the money added and the tolls taken since. Unknown until the starting balance is entered.
 * @param topUps and `tolls` are totals */
export const fastagBalance = (opening: number | null, topUps: number, tolls: number) => opening === null ? null : opening + topUps - tolls;

/** Why a toll needs a person: it is close to a trip change, on no trip, or the trips changed since someone settled it. */
export type Check = 'change' | 'none' | 'moved';
/** A trip, or idle time when `id` is null. Trips come first, so that a trip wins where the two overlap. `before` is all the time before the truck's records begin. */
export type Span = { id: number | null; started_at: string; ended_at: string | null; before?: true };
/** Whether a toll is older than the truck's records. It then belongs to no trip, whatever a person says, and nobody is asked about it. */
export const isBefore = (at: string, spans: Span[]) => spans.some(s => s.before && at < s.ended_at!);
/** How close to a trip change is too close to be sure, in minutes. */
const NEAR = USUAL.tollMinutes;
const apart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b));

/** The trips that began or ended close to a toll. */
export const tripsAround = (at: string, trips: Span[], minutes = NEAR) => trips.flatMap(t => t.id !== null && [t.started_at, t.ended_at].some(change => change && apart(change, at) <= minutes * 60_000) ? [t.id] : []);

/** The trip a truck was on when it passed a toll. `trips` are that truck's. Idle time explains a toll on no trip. */
export function matchToll(at: string, trips: Span[], minutes = NEAR): { tripId: number | null; check: Check | null } {
  if (isBefore(at, trips)) return { tripId: null, check: null };
  const during = trips.find(t => t.started_at <= at && (!t.ended_at || at < t.ended_at)), tripId = during?.id ?? null;
  const near = tripsAround(at, trips, minutes).length > 0;
  return { tripId, check: near ? 'change' : during ? null : 'none' };
}

/** Where a toll is. `autoTripId` is what the times alone say. `settled` is empty unless a person decided, and then notes what the trips looked like. */
export type Place = { tripId: number | null; autoTripId: number | null; check: Check | null; settled: string | null };

/** What a person's answer rested on: what the times said, and the end of the chosen trip that the toll lies beyond. It goes by the usual limit, so changing the limit in Settings asks nothing again. */
function basis(at: string, trips: Span[], tripId: number | null) {
  const { tripId: auto, check } = matchToll(at, trips), chosen = tripId === null ? undefined : trips.find(t => t.id === tripId);
  const edge = !chosen ? null : at < chosen.started_at ? chosen.started_at : chosen.ended_at && at >= chosen.ended_at ? chosen.ended_at : null;
  return [auto, check, edge].map(part => part ?? '-').join(' ');
}
/** A person's answer: a trip, or none for the truck's own cost. */
export const settle = (at: string, trips: Span[], tripId: number | null): Place => (
  { tripId, autoTripId: matchToll(at, trips).tripId, check: null, settled: basis(at, trips, tripId) });

/** Places a toll again after the trips changed. A person's answer is never replaced while its trip is on the truck; if the trips now say something new, it is asked about again. */
export function updatePlace(at: string, trips: Span[], was?: Pick<Place, 'tripId' | 'settled'>, minutes = NEAR): Place {
  const { tripId, check } = matchToll(at, trips, minutes);
  if (!was?.settled || isBefore(at, trips) || (was.tripId !== null && !trips.some(t => t.id === was.tripId))) return { tripId, autoTripId: tripId, check, settled: null };
  const stands = tripId === was.tripId || basis(at, trips, was.tripId) === was.settled;
  return { tripId: was.tripId, autoTripId: tripId, check: stands ? null : 'moved', settled: was.settled };
}

/** A statement runs from its first entry to its last, so a short gap between two files is normal. A longer one may be a week nobody uploaded. */
const USUAL_GAP = 24 * 3_600_000;
export type Statement = { covers_from: string; covers_to: string };
/** Whether the uploaded statements hold every toll of a trip, with the days in which late ones can still arrive. */
export function coversTrip(startedAt: string, endedAt: string, statements: Statement[]) {
  let reached = -Infinity;
  for (const s of [...statements].sort((a, b) => a.covers_from.localeCompare(b.covers_from))) {
    if (s.covers_from > startedAt && Date.parse(s.covers_from) > reached + USUAL_GAP) break;
    reached = Math.max(reached, Date.parse(s.covers_to));
  }
  return reached >= Date.parse(tollsUntil(endedAt));
}
