// One thing on Needs review, as every kind of record describes it, and which of them were already checked by a person.
import type { Queryable } from './db.ts';

export type Item = {
  /** What it is about. It stays the same while its figures change. */
  id: string; kind: string;
  /** What a person's "Checked, it's fine" rests on. The item returns when these change. */
  figures: string;
  /** 1 possible loss, 2 profit may be wrong, 3 money to collect, 4 tidy up, 5 renewals. */
  group: 1 | 2 | 3 | 4 | 5;
  truck_id: number | null;
  /** Whether it keeps trips from closing, and which. Without a list, those are the trips the truck was on at the time. */
  stops: boolean; trip_ids: number[] | null;
  /** Where it goes in the list, and that time in words. */
  at: string; until: string; when: string;
  /** What it is in a word or two, and the one figure that matters. */
  name: string; much: string;
  text: string;
  /** The page that puts the record right, if there is one. */
  fix: { label: string; href: string } | null;
  can_check: boolean;
  /** Shown in red. `expired` also brings its whole group to the top. */
  red: boolean; expired: boolean;
  refill_id: number | null; toll_ids: number[];
};
type Moment = string | number;
type Kind = keyof typeof NAMES;
type Draft = { kind: Kind } & Pick<Item, 'group' | 'text' | 'truck_id'> & Partial<Pick<Item, 'name' | 'much' | 'stops' | 'trip_ids' | 'can_check' | 'red' | 'expired' | 'refill_id' | 'toll_ids'>> & {
  key: Moment[]; figures?: Moment[]; from: Moment; to?: Moment;
  /** Left empty when only the order needs a time. */
  when?: ''; fix?: [label: string, href: string];
};

/** The short name of each kind, unless the item brings its own. */
const NAMES = {
  loss: 'Fuel gone', fast: 'Fuel used fast', rise: 'Fuel rose', silence: 'No Tata data', silent: 'No Tata data', short: 'Fuel does not add up', start: 'Starting fuel', 'start-fuel': 'Starting fuel',
  found: 'Refill without bill', bill: 'Bill and fuel differ', gapOk: 'Pump and payment differ', priceOk: 'Fuel price', tankOk: 'More than full tank', odometerOk: 'Odometer', odometer: 'Odometer',
  'mileage-trip': 'Extra fuel used', 'mileage-refill': 'Extra fuel used', payer: 'Who paid?',
  freight: 'Unusual freight', over: 'Too much received', 'long-trip': 'Long trip', overdue: 'Freight overdue', 'old-freight': 'Freight overdue', proof: 'Delivery proof', diary: 'Diary total', bhatta: 'Driver bhatta',
  still: 'Not moving', salary: 'Driver salary', 'no-driver': 'Driver not chosen', statement: 'FASTag statement',
  unclear: 'Unknown FASTag entry', 'toll-change': 'Toll near trip change', 'toll-none': 'Toll without trip', 'toll-moved': 'Trip dates changed', 'same-toll': 'Toll charged twice', tag: 'Unknown tag', 'same-expense': 'Entered twice',
  paper: '' // brings its own
};
const isDay = (at: Moment) => typeof at === 'string' && at.length === 10;
const iso = (at: Moment) => new Date(isDay(at) ? `${at}T00:00+05:30` : at).toISOString();
const clock = (at: Moment) => new Date(iso(at)).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', ...(!isDay(at) && { hour: 'numeric', minute: '2-digit' }) });
/** "25 Dec, 8:42 am to 8:46 pm". The day is said twice only when it changes. */
export function sayWhen(from: Moment, to: Moment = from) {
  const [a, b] = [clock(from), clock(to)], day = `${a.split(',')[0]}, `;
  return a === b ? a : `${a} to ${b.startsWith(day) ? b.slice(day.length) : b}`;
}

export const reviewItem = ({ kind, key, figures = [], from, to = from, when, fix, ...rest }: Draft): Item => ({
  stops: false, trip_ids: null, much: '', name: NAMES[kind], can_check: true, red: false, expired: false, refill_id: null, toll_ids: [], ...rest, kind,
  id: [kind, ...key].join(' '), figures: figures.join(' '), at: iso(from), until: iso(to), when: when ?? sayWhen(from, to), fix: fix ? { label: fix[0], href: fix[1] } : null
});

/** Leaves out the items a person has checked, as long as their figures are the same. Checked tolls are settled in their own record, so one that is listed was asked about again since. */
export async function openItems(q: Queryable, items: Item[]) {
  const checked = new Set((await q.query<{ item: string; figures: string }>('SELECT item, figures FROM review_check')).rows.map(c => `${c.item}|${c.figures}`));
  return items.filter(i => i.toll_ids.length || !checked.has(`${i.id}|${i.figures}`));
}
