// Closed trips that an entry changes. They are listed before anything is saved, and the person gives a reason.
import { Ask, Bad } from './bad.ts';
import type { Queryable } from './db.ts';
import { text, type Input } from './read.ts';
import type { Change, Values } from './records.ts';

export type ClosedTrip = { route: string; truck: string; was: number; /** Empty when the trip is being deleted. */ now: number | null };
export class AskClosed extends Ask {
  trips: ClosedTrip[];
  /** What was already typed as the reason. */
  reason: string | null;
  constructor(trips: ClosedTrip[], reason: string | null) {
    super(!trips.length ? 'A trip is already closed. Why is this changing?' : trips.length === 1 ? 'This changes a closed trip.' : `This changes ${trips.length} closed trips.`, 'closedOk', ['No, go back', 'Yes, save it']);
    this.trips = trips;
    this.reason = reason;
  }
}

/** The person's own words for why, from whichever box the form had for it. */
export const reasonOf = (input: Input) => [input.closedReason, input.reason, input.why].map(r => text(r).slice(0, 300)).find(Boolean) ?? null;

/** What the app works out on a trip by itself. Any other column is a person's entry, so a new worked-out column must be added here. */
const WORKED_OUT = ['fuel_milli', 'fuel_cost', 'fuel_km', 'fuel_state', 'fuel_by', 'tolls', 'profit'];
/** Starting figures. They change freely only until a trip closes: the truck's own first trip, or any trip for those of the business. */
const OPENING: string[] = ['opening', 'driver_opening', 'old_money', 'fuel_start'] satisfies Change['record'][];
type Row = { id: number; route: string; truck: string; profit: number; ended_at: string; fuel_cost: number | null; fuel_state: string | null };

/** Follows the changes of one entry. `old` is the whole record before it, and `changed` the names of what is different now. */
export class ClosedTrips {
  /** Trips the entry itself is about, rather than those it reaches through fuel or tolls. */
  #direct = new Set<number>();
  /** Those whose own window the person had open: the trip was edited, or one of its extras or deductions. */
  #own = new Set<number>();
  #profits = new Map<number, number>();
  #hadFuel = new Set<number>();
  /** Trips closed by this same entry. */
  #closing = new Set<number>();
  /** Trips brought back from Deleted records. Only another profit than they had is a change to them. */
  #restored = new Set<number>();
  /** Something was deleted or restored, so there is no form in which a person could put a trip right first. */
  #moved = false;
  /** The trucks whose starting figures changed, and null for those of the business. */
  #opening = new Set<number | null>();
  #deleted: Values[] = [];
  #happened: string | null = null;

  saw({ record, id, values, happened }: Change, old: Values | null, changed: string[]) {
    this.#happened ??= happened ?? null;
    if (!changed.length) return;
    if (old && OPENING.includes(record) && changed.some(column => column !== 'matched_month')) this.#opening.add((old.truck_id as number | undefined) ?? null);
    if (record !== 'trip') { this.#touched(record, old, values); return; }
    if (id === undefined || !old) return;
    if (changed.includes('closed_at')) this.#closing.add(id);
    if (changed.includes('profit') && old.profit !== null && !this.#profits.has(id)) this.#profits.set(id, old.profit as number);
    if (changed.includes('fuel_cost') && old.fuel_cost !== null) this.#hadFuel.add(id);
    if (changed.some(column => !WORKED_OUT.includes(column))) { this.#direct.add(id); this.#own.add(id); }
  }
  /** A whole record was deleted or restored. */
  moved(record: Change['record'], row: Values, deleted: boolean) {
    this.#moved = true;
    if (OPENING.includes(record)) this.#opening.add(null);
    if (record !== 'trip') this.#touched(record, row);
    else if (!deleted) this.#restored.add(row.id as number);
    else if (row.closed_at) this.#deleted.push(row);
  }
  /** What a person enters for a trip is about that trip. */
  #touched(record: Change['record'], ...rows: (Values | null)[]) {
    for (const row of rows) if (row?.trip_id && (record === 'trip_line' || record === 'freight_receipt' || (record === 'expense' && row.counts_in === 'trip'))) {
      this.#direct.add(row.trip_id as number);
      if (record === 'trip_line') this.#own.add(row.trip_id as number);
    }
  }

  /** Lists the closed trips and asks why, unless that was answered, or the person gave a reason in the window of the only one. A new entry from after a trip ended, such as the next full refill, changes it without a question. */
  async askWhy(tx: Queryable, input: Input) {
    const rows = (await tx.query<Row>(
      `SELECT t.id, t.from_place || ' to ' || t.to_place AS route, k.name AS truck, t.profit, t.ended_at, t.fuel_cost, t.fuel_state FROM trip t JOIN truck k ON k.id = t.truck_id
       WHERE t.closed_at IS NOT NULL AND t.id = ANY($1) ORDER BY t.started_at, t.id`, [[...this.#direct, ...this.#profits.keys()]])).rows.filter(t => !this.#closing.has(t.id));
    const direct = (t: Row) => this.#direct.has(t.id) && !this.#restored.has(t.id), was = (t: Row) => this.#profits.get(t.id) ?? t.profit;
    const lost = rows.find(t => t.fuel_cost === null && this.#hadFuel.has(t.id));
    if (lost && !this.#moved) throw new Bad(lost.fuel_state === 'before' ? `The starting fuel must be from before ${lost.route}, which is closed.` : `Enter the odometer. The fuel cost of ${lost.route}, which is closed, needs it.`);
    const listed = rows.filter(t => direct(t) || was(t) !== t.profit);
    if (!this.#deleted.length && !listed.some(t => direct(t) || !this.#happened || t.ended_at > this.#happened)) {
      if (this.#opening.size && !reasonOf(input) && (await tx.query('SELECT 1 FROM trip WHERE closed_at IS NOT NULL AND ($1 OR truck_id = ANY($2)) LIMIT 1', [this.#opening.has(null), [...this.#opening].filter(id => id !== null)])).rows.length) throw new AskClosed([], null);
      return;
    }
    if (reasonOf(input) && (input.closedOk === true || (!this.#deleted.length && listed.length === 1 && this.#own.has(listed[0]!.id)))) return;
    const names = new Map((await tx.query<{ id: number; name: string }>('SELECT id, name FROM truck')).rows.map(k => [k.id, k.name]));
    const deleted = this.#deleted.map(t => ({ route: `${t.from_place} to ${t.to_place}`, truck: names.get(t.truck_id as number)!, was: t.profit as number, now: null }));
    throw new AskClosed([...deleted, ...listed.map(t => ({ route: t.route, truck: t.truck, was: was(t), now: t.profit }))], reasonOf(input));
  }
}
