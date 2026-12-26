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
  text: string;
  /** The page that puts the record right, if there is one. */
  fix: { label: string; href: string } | null;
  can_check: boolean;
  /** Shown in red. `expired` also brings its whole group to the top. */
  red: boolean; expired: boolean;
  refill_id: number | null; toll_ids: number[];
};
type Moment = string | number;
type Draft = Pick<Item, 'kind' | 'group' | 'text' | 'truck_id'> & Partial<Pick<Item, 'stops' | 'trip_ids' | 'can_check' | 'red' | 'expired' | 'refill_id' | 'toll_ids'>> & {
  key: Moment[]; figures?: Moment[]; from: Moment; to?: Moment;
  /** Left empty when only the order needs a time. */
  when?: ''; fix?: [label: string, href: string];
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
  stops: false, trip_ids: null, can_check: true, red: false, expired: false, refill_id: null, toll_ids: [], ...rest, kind,
  id: [kind, ...key].join(' '), figures: figures.join(' '), at: iso(from), until: iso(to), when: when ?? sayWhen(from, to), fix: fix ? { label: fix[0], href: fix[1] } : null
});

/** Leaves out the items a person has checked, as long as their figures are the same. Checked tolls are settled in their own record, so one that is listed was asked about again since. */
export async function openItems(q: Queryable, items: Item[]) {
  const checked = new Set((await q.query<{ item: string; figures: string }>('SELECT item, figures FROM review_check')).rows.map(c => `${c.item}|${c.figures}`));
  return items.filter(i => i.toll_ids.length || !checked.has(`${i.id}|${i.figures}`));
}
