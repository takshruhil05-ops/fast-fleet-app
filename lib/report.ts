// The Excel file for the dates chosen on Home: profit and loss, expenses, and cash and money due.
// Every total is a formula. The figure saved beside it is the app's own, for programs that do not work formulas out.
import type { Move } from './cash-rules.ts';
import { gatherCash } from './cash.ts';
import { costBetween } from './cost-rules.js';
import { balanceAround } from './driver-rules.js';
import type { Db } from './db.ts';
import { dayInIndia, daysSince, sum } from './expense-rules.js';
import { sayDay } from './fuel-rules.ts';
import type { Input } from './read.ts';
import { columnName, dayNumber, workbook, type Cell, type Look, type Sheet } from './xlsx.ts';

type Gathered = Awaited<ReturnType<typeof gatherCash>>;
type Trip = Gathered['page']['trucks'][number]['trips'][number];
type Row = (Cell | null)[];

const ALL = 'All trucks', NO_NAME = 'No driver chosen';
const cell = (look: Look, value: Cell['value'], formula?: string): Cell => ({ look, value, ...(formula !== undefined && { formula }) });
const text = (value: string | null) => cell('text', value);
const rs = (paise: number, formula?: string, look: Look = 'money') => cell(look, paise / 100, formula);
const day = (value: string | null, none: string | null = null) => value ? cell('date', dayNumber(value.length > 10 ? dayInIndia(value) : value)) : text(none);
const heads = (...names: string[]): Row => names.map(name => name.startsWith('>') ? cell('headRight', name.slice(1)) : cell('head', name));
const route = (t: { from_place: string; to_place: string }) => `${t.from_place} to ${t.to_place}`;
const add = <T>(rows: T[], of: (row: T) => number) => rows.reduce((all, row) => all + of(row), 0);
/** The cells of a column from one row to another. */
const span = (column: string, top: number, bottom: number) => `$${column}$${top}:$${column}$${bottom}`;
/** The rows of a table. An empty one still has a row, so that its formulas have something to add up. */
const orNone = (rows: Row[], none: string): Row[] => rows.length ? rows : [[text(none)]];

const SHEETS = { profit: 'Profit and loss', expenses: 'Expenses', cash: 'Cash and money due' };

type Entry = { on: string | null; group: 'Trip' | 'Truck' | 'Other' | 'Monthly' | 'Idle'; truck: string; driver: string | null; trip: number | null; route: string | null; what: string; amount: number; paidBy: string | null };
const PAYER = { business: 'Business', driver: 'Driver', unknown: 'Not known' };
function payersOf(e: Gathered['expenses'][number]) {
  const names = [...new Set(e.payments.filter(p => p.amount).map(p => PAYER[p.paid_by]))].map((name, i) => i ? name.toLowerCase() : name).join(' and ');
  return !names ? 'Not paid' : e.left > 0 ? `${names}, part not paid` : names;
}

/** Everything that lowers the profit, apart from the fuel, tolls, fee and bhatta of each trip. */
function entriesOf({ page, trips, balances, costs, expenses }: Gathered): Entry[] {
  const { from, to } = page, byId = new Map(trips.map(t => [t.id, t])), counted = new Set(page.trucks.flatMap(k => k.trips.map(t => t.id)));
  const trucks = new Map(page.trucks.map(k => [k.id, k.name])), drivers = new Map(balances.drivers.map(d => [d.id, d.name]));
  const spent = expenses.filter(e => e.counts_in === 'trip' ? counted.has(e.trip_id!) : e.spent_on >= from && e.spent_on <= to).map((e): Entry => {
    const trip = e.trip_id === null ? undefined : byId.get(e.trip_id), driver = e.payments.find(p => p.driver_id)?.driver_id ?? trip?.driver_id;
    return {
      on: e.spent_on, group: ({ trip: 'Trip', truck: 'Truck', other: 'Other' } as const)[e.counts_in], truck: e.truck_id === null ? ALL : trucks.get(e.truck_id)!, driver: driver ? drivers.get(driver)! : null,
      trip: trip?.id ?? null, route: trip ? route(trip) : null, what: e.what, amount: e.amount, paidBy: payersOf(e)
    };
  }).reverse();
  const regular = (truck: string, group: Entry['group'], what: string, amount: number, driver: string | null = null): Entry => ({ on: null, group, truck, driver, trip: null, route: null, what, amount, paidBy: group === 'Idle' ? null : PAYER.business });
  return [
    ...spent,
    ...page.trucks.flatMap(k => k.lines.flatMap(l => l.kind === 'cost' ? [regular(k.name, 'Monthly', l.what!, l.amount)] : l.kind === 'salary' ? [regular(k.name, 'Monthly', 'Driver salary', l.amount, l.what!)]
      : l.kind === 'idle' ? [regular(k.name, 'Idle', 'Fuel while idle', l.fuel!), regular(k.name, 'Idle', 'Tolls while idle', l.tolls!)] : [])),
    ...costs.filter(c => c.truck_id === null).map(c => regular(ALL, 'Monthly', c.name, costBetween(c, from, to)))
  ].filter(e => e.amount);
}

function expensesSheet(entries: Entry[], dates: string) {
  const GROUPS = [['Trip expenses', 'Trip'], ['Truck expenses', 'Truck'], ['Other expenses', 'Other'], ['Monthly costs and salary', 'Monthly'], ['Fuel and tolls while idle', 'Idle']] as const;
  const top = 5, total = top + GROUPS.length, shared = total + 1, head = shared + 4, first = head + 1, last = first + Math.max(1, entries.length) - 1;
  const list = (column: string) => span(column, first, last), all = sum(entries);
  const rows: Row[] = [
    [cell('title', SHEETS.expenses)], [cell('note', dates)], [cell('note', 'A trip\'s expenses count on the day the trip ended.')],
    heads('Group', '>Entries', '>Amount'),
    ...GROUPS.map(([name, group]): Row => {
      const own = entries.filter(e => e.group === group);
      return [text(name), cell('count', own.length, `COUNTIFS(${list('B')},"${group}")`), rs(sum(own), `SUMIFS(${list('H')},${list('B')},"${group}")`)];
    }),
    [cell('total', 'All expenses'), cell('totalCount', entries.length, `SUM(B${top}:B${total - 1})`), rs(all, `SUM(C${top}:C${total - 1})`, 'totalMoney')],
    [text('Shared by all trucks'), cell('count', entries.filter(e => e.truck === ALL).length, `COUNTIFS(${list('C')},"${ALL}")`), rs(sum(entries.filter(e => e.truck === ALL)), `SUMIFS(${list('H')},${list('C')},"${ALL}")`)],
    [],
    [cell('heading', 'Every expense'), null, null, null, null, null, cell('note', 'Total shown'), rs(all, `SUBTOTAL(109,${list('H')})`, 'bold')],
    [], heads('Date', 'Group', 'Truck', 'Driver', 'Trip no.', 'Route', 'What for', '>Amount', 'Paid by'),
    ...orNone(entries.map(e => [day(e.on), text(e.group), text(e.truck), text(e.driver), cell('number', e.trip), text(e.route), text(e.what), rs(e.amount), text(e.paidBy)]), 'None')
  ];
  const at = (column: string) => `${SHEETS.expenses}!${list(column)}`;
  const sheet: Sheet = { name: SHEETS.expenses, colour: 'blue', widths: [26, 11, 14, 15, 10, 30, 32, 14, 28], rows, filter: `A${head}:I${last}` };
  return { sheet, amount: at('H'), group: at('B'), truck: at('C'), trip: at('E'), what: at('G'), shared: `${SHEETS.expenses}!$C$${shared}` };
}

const DIARY = 'Diary total';
/** By its words and not by the record, because that is all the formula in the file can see. Excel takes no notice of capitals. */
const isDiary = (e: Entry) => e.what.toLowerCase() === DIARY.toLowerCase();
/** Rows whose cell is, or is not, exactly this. SUMIFS would read a truck called 07 or R* as a pattern. */
const where = (cells: string, sign: '=' | '<>', wanted: string) => `--(${cells}${sign}${wanted})`;
function profitSheet({ page, trips }: Gathered, entries: Entry[], list: ReturnType<typeof expensesSheet>, dates: string) {
  const names = new Map(page.trucks.map(k => [k.id, k.name])), own = page.trucks.flatMap(k => k.trips).sort((a, b) => a.ended_at!.localeCompare(b.ended_at!) || a.id - b.id), running = trips.filter(t => t.stage === 'running').reverse();
  const lineSum = (t: Trip, kind: string) => sum(t.lines.filter(l => l.kind === kind)), ofTrip = (t: Trip, diary: boolean) => sum(entries.filter(e => e.group === 'Trip' && e.trip === t.id && isDiary(e) === diary));
  const extras = (t: Trip) => lineSum(t, 'extra') - lineSum(t, 'deduction'), taxed = own.some(t => t.stage !== 'cancelled' && (t.gst || t.tds)), tax = (t: Trip, key: 'gst' | 'tds') => t.stage === 'cancelled' ? 0 : t[key];
  const status = (t: Trip) => t.stage === 'cancelled' ? 'Cancelled' : t.stage === 'closed' ? 'Closed' : t.to_review.length ? 'Provisional, needs review' : 'Provisional';
  const inTrip = (r: number, diary: '' | '<>') => `SUMIFS(${list.amount},${list.trip},$B${r},${list.group},"Trip",${list.what},"${diary}${DIARY}")`;

  // What each trip shows after its freight. `sign` is what it does to the profit. A column marked `rare` is there only when a trip uses it.
  type Money = { name: string; sign: 1 | -1 | 0; of: (t: Trip) => number; formula?: (row: number) => string; rare?: boolean };
  const before: Money[] = ([
    { name: 'Platform fee', sign: -1, of: t => t.fee }, { name: 'Fuel', sign: -1, of: t => t.fuel_cost ?? 0 }, { name: 'Tolls', sign: -1, of: t => t.tolls },
    { name: DIARY, sign: -1, of: t => ofTrip(t, true), formula: r => inTrip(r, '') }, { name: 'Other trip expenses', sign: -1, of: t => ofTrip(t, false), formula: r => inTrip(r, '<>') },
    { name: 'Bhatta', sign: -1, of: t => t.bhatta ?? 0 }, { name: 'Extras less deductions', sign: 1, of: extras, rare: true }, { name: 'Written off', sign: -1, of: t => t.written_off, rare: true }
  ] satisfies Money[] as Money[]).filter(c => !c.rare || own.some(t => c.of(t)));
  const after: Money[] = taxed ? [{ name: 'GST', sign: 0, of: t => tax(t, 'gst') }, { name: 'TDS', sign: 0, of: t => tax(t, 'tds') }] : [];
  const FREIGHT = 7, columnOf = (i: number) => columnName(FREIGHT + 1 + i), PROFIT = columnOf(before.length), STATUS = columnOf(before.length + 1), afterAt = (i: number) => columnOf(before.length + 3 + i);
  const freight = (t: Trip) => t.earned - extras(t);

  const firstTruck = 6, totalTruck = firstTruck + Math.max(1, page.trucks.length), headTrip = totalTruck + 3, first = headTrip + 1, last = first + Math.max(1, own.length) - 1;
  const inTrips = (column: string) => span(column, first, last), sumOf = (column: string, top: number, bottom: number) => `SUM(${column}${top}:${column}${bottom})`, shareOf = (n: number) => `INT(ROUND(${list.shared}*100,0)*${n}/${page.trucks.length})`;
  const state = (final: boolean, estimated: boolean) => `${final ? 'Final' : 'Provisional'}${estimated ? ', estimated' : ''}`, done = (rows: Trip[]) => rows.filter(t => t.stage !== 'cancelled').length;
  const trucks = page.trucks.map((k, i): Row => {
    const r = firstTruck + i;
    return [
      text(k.name), cell('count', done(k.trips), `SUMPRODUCT(${where(inTrips('A'), '=', `A${r}`)},${where(inTrips(STATUS), '<>', '"Cancelled"')})`), rs(add(k.trips, freight), `SUMPRODUCT(${where(inTrips('A'), '=', `A${r}`)},${inTrips('G')})`),
      rs(k.trip_profit, `SUMPRODUCT(${where(inTrips('A'), '=', `A${r}`)},${inTrips(PROFIT)})`), rs(k.trip_profit - k.profit, `SUMPRODUCT(${where(list.truck, '=', `A${r}`)},${where(list.group, '<>', '"Trip"')},${list.amount})+(${shareOf(i + 1)}-${shareOf(i)})/100`),
      rs(k.profit, `D${r}-E${r}`, 'bold'), text(state(k.final, k.estimated))
    ];
  });
  const tripProfit = add(own, t => t.profit!), column = (letter: string) => sumOf(letter, firstTruck, totalTruck - 1);
  const rows: Row[] = [
    [cell('title', SHEETS.profit)], [cell('note', dates)], page.first_month ? [cell('note', 'First month, incomplete')] : page.checking ? [cell('note', 'Still being checked')] : [],
    [cell('heading', 'Trucks')], heads('Truck', '>Trips', '>Freight', '>Trip profit', '>Truck expenses', '>Truck profit', 'Status'), ...orNone(trucks, 'No trucks yet'),
    [cell('total', ALL), cell('totalCount', done(own), column('B')), rs(add(own, freight), column('C'), 'totalMoney'), rs(tripProfit, column('D'), 'totalMoney'), rs(tripProfit - page.profit, column('E'), 'totalMoney'), rs(page.profit, column('F'), 'totalMoney'), cell('total', state(page.final, page.estimated))],
    [], [cell('heading', 'Trips')],
    heads('Truck', 'Trip no.', 'Unloaded', 'From', 'To', 'Source', '>Freight', ...before.map(c => `>${c.name}`), '>Trip profit', 'Status', 'Fuel figure', ...after.map(c => `>${c.name}`)),
    ...orNone(own.map((t, i) => {
      const r = first + i;
      return [
        text(names.get(t.truck_id)!), cell('number', t.id), day(t.ended_at), text(t.from_place), text(t.cancel_place ?? t.to_place), text(t.source), rs(freight(t)), ...before.map(c => rs(c.of(t), c.formula?.(r))),
        rs(t.profit!, `G${r}${before.map((c, n) => `${c.sign > 0 ? '+' : '-'}${columnOf(n)}${r}`).join('')}`, 'bold'), text(status(t)), text(t.estimated ? 'Estimated' : t.fuel_state === 'real' ? 'Final' : 'Not known'), ...after.map(c => rs(c.of(t)))
      ];
    }), 'No trips ended on these dates'),
    [cell('total', 'All trips'), ...Array<Cell>(5).fill(cell('total', null)), rs(add(own, freight), sumOf('G', first, last), 'totalMoney'), ...before.map((c, i) => rs(add(own, c.of), sumOf(columnOf(i), first, last), 'totalMoney')),
      rs(tripProfit, sumOf(PROFIT, first, last), 'totalMoney'), cell('total', null), cell('total', null), ...after.map((c, i) => rs(add(own, c.of), sumOf(afterAt(i), first, last), 'totalMoney'))]
  ];
  if (running.length) rows.push([], [cell('heading', 'Still running, not counted above')], heads('Truck', 'Trip no.', 'Started', 'From', 'To', 'Source', '>Freight', '>Platform fee', '>Fuel so far', '>Tolls so far', '>Expenses so far'),
    ...running.map((t): Row => [text(names.get(t.truck_id)!), cell('number', t.id), day(t.started_at), text(t.from_place), text(t.to_place), text(t.source), rs(t.freight), rs(t.fee), rs(t.fuel_cost ?? 0), rs(t.tolls), rs(t.costs)]));
  const sheet: Sheet = { name: SHEETS.profit, colour: 'green', widths: [16, 10, 14, 16, 16, 14, 22, ...before.map(() => 12), 14, 24, 13, ...after.map(() => 12)], rows };
  return { sheet, total: `'${SHEETS.profit}'!$F$${totalTruck}` };
}

const overdue = (days: number) => `${days} day${days === 1 ? '' : 's'} overdue`;
function cashSheet({ page, trips, old, balances, cash }: Gathered, profitTotal: string, dates: string) {
  const { from, to } = page, trucks = new Map(page.trucks.map(k => [k.id, k.name])), routes = new Map(trips.map(t => [t.id, route(t)])), names = new Map(balances.drivers.map(d => [d.id, d.name]));
  const rows: Row[] = [[cell('title', SHEETS.cash)], [cell('note', dates)], []], next = () => rows.length + 1;
  const totalRow = (name: string, ...sums: { paise: number; column: string; top: number }[]): Row => [cell('total', name), ...sums.map(({ paise, column, top }) => rs(paise, `SUM(${column}${top}:${column}${next() - 1})`, 'totalMoney'))];

  rows.push([cell('heading', 'Why cash differs from profit')], [cell('note', 'Bank account only.')], heads('', '>Amount'));
  const steps = next();
  rows.push([text('Profit'), rs(page.profit, profitTotal)], ...cash.steps.map((s): Row => [text(s.name), rs(s.amount)]));
  rows.push(totalRow('Cash added to the bank', { paise: cash.total, column: 'B', top: steps }));
  const check = next(); // filled in below, once the rows of all money are known
  rows.push([], [], [cell('heading', `Freight still due today, ${sayDay(page.today)}`)], heads('Route', '>Still due', 'Due date', 'Status', 'Source', 'Truck', 'Trip no.'));

  const owing = trips.filter(t => t.stage !== 'running' && t.due > 0).sort((a, b) => (a.due_on ?? '9').localeCompare(b.due_on ?? '9') || a.id - b.id), dueTop = next();
  const dueState = (t: typeof owing[number]) => {
    const late = t.due_on ? daysSince(t.due_on) : 0;
    return late > 0 ? overdue(late) : t.due_on ? 'Not due yet' : t.stage === 'cancelled' ? 'Trip cancelled' : t.proof_sent ? 'Proof not approved' : 'Proof not sent';
  };
  const oldOwing = old.filter(m => m.kind === 'freight' && m.left > 0), late = (on: string | null) => on && daysSince(on) > 0 ? overdue(daysSince(on)) : on ? 'Not due yet' : 'From before the start';
  rows.push(...orNone([...oldOwing.map((m): Row => [text(m.name), rs(m.left), day(m.due_on, 'Not set'), text(late(m.due_on)), text(m.source)]),
    ...owing.map((t): Row => [text(route(t)), rs(t.due), day(t.due_on, 'Not set'), text(dueState(t)), text(t.source), text(trucks.get(t.truck_id)!), cell('number', t.id)])], 'Nothing'));
  rows.push(totalRow('Total still due', { paise: add(owing, t => t.due) + add(oldOwing, m => m.left), column: 'B', top: dueTop }));

  rows.push([], [cell('heading', 'Driver balances')], [cell('note', 'Below zero, the driver holds your money.')],
    heads('Driver', `>Owed on ${sayDay(from)}`, '>Bhatta', '>Salary', '>Paid from own cash', '>Money sent', '>Freight collected', `>Owed on ${sayDay(to)}`));
  const driverTop = next(), people = [...balances.drivers.map(d => ({ name: d.name, lines: d.lines })), ...(balances.nobody.length ? [{ name: NO_NAME, lines: balances.nobody }] : [])].map(({ name, lines }) => {
    const { start, during, end } = balanceAround(lines, from, to), of = (...kinds: string[]) => sum(during.filter(l => kinds.includes(l.kind)));
    // A starting balance entered for one of these days belongs to what was owed before them.
    return { name, figures: [start + add(during.filter(l => l.kind === 'opening'), l => l.change), of('bhatta'), of('salary'), of('expense', 'refill'), of('sent'), of('freight')], end };
  });
  rows.push(...orNone(people.map((p, i) => { const r = driverTop + i; return [text(p.name), ...p.figures.map(f => rs(f)), rs(p.end, `B${r}+C${r}+D${r}+E${r}-F${r}-G${r}`, 'bold')]; }), 'No drivers yet'));
  rows.push(totalRow('All drivers', ...['B', 'C', 'D', 'E', 'F', 'G'].map((column, i) => ({ paise: add(people, p => p.figures[i]!), column, top: driverTop })), { paise: add(people, p => p.end), column: 'H', top: driverTop }));

  rows.push([], [cell('heading', 'All money in and out of the bank')], heads('What', '>Money in', '>Money out', 'Date', 'Truck', 'Trip no.', 'Note'));
  const moneyTop = next(), note = (m: Move) => m.what ?? (m.trip_id ? routes.get(m.trip_id)! : m.driver_id !== undefined ? names.get(m.driver_id!) ?? NO_NAME : null);
  rows.push(...orNone(cash.moves.map(m => [text(m.kind), m.amount > 0 ? rs(m.amount) : null, m.amount < 0 ? rs(-m.amount) : null, day(m.on), text(m.truck_id === null ? null : trucks.get(m.truck_id)!), cell('number', m.trip_id ?? null), text(note(m))]), 'Nothing'));
  const money = next();
  rows.push(totalRow('All money', { paise: cash.moneyIn, column: 'B', top: moneyTop }, { paise: cash.moneyOut, column: 'C', top: moneyTop }));
  const banked = cash.moneyIn - cash.moneyOut;
  rows[check - 1] = [text('Money in minus money out'), rs(banked, `B${money}-C${money}`), cell('text', banked === cash.total ? 'Matches' : 'Does not match', `IF(ROUND(B${check - 1}-B${check},2)=0,"Matches","Does not match")`)];
  return { name: SHEETS.cash, colour: 'amber', widths: [58, 15, 15, 20, 18, 15, 28, 16], rows } satisfies Sheet;
}

export async function reportFile(db: Db, input: Input) {
  const all = await gatherCash(db, input), { from, to } = all.page, dates = `${from === to ? sayDay(from) : `${sayDay(from)} to ${sayDay(to)}`}. Amounts in rupees.`;
  const entries = entriesOf(all), expenses = expensesSheet(entries, dates), profit = profitSheet(all, entries, expenses, dates);
  return { name: `Fast Fleet ${from} to ${to}.xlsx`, bytes: workbook([profit.sheet, expenses.sheet, cashSheet(all, profit.total, dates)]) };
}
