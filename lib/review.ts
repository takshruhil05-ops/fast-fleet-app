// What a person should look at in the saved records, and the trips it keeps from closing. The rest of Needs review, about the trips themselves and the papers, is in `home.ts` and `papers.ts`.
import type { Db, Queryable } from './db.ts';
import { expenseItems, loadTripList } from './expenses.ts';
import { tollItems } from './fastag.ts';
import { fuelItems } from './fuel.ts';
import type { Item } from './review-items.ts';
import { openItems } from './review-items.ts';

/** Everything still open about fuel, tolls and expenses. `fuel` holds the fuel items, where a page has them already; `truckIds` are the trucks to look at otherwise. */
export async function recordItems(q: Queryable, { fuel, truckIds = [] }: { fuel?: Item[]; truckIds?: number[] }): Promise<Item[]> {
  const items = await openItems(q, [...fuel ?? await fuelItems(q, truckIds), ...await tollItems(q), ...await expenseItems(q)]), trips = await loadTripList(q);
  return items.map(i => {
    if (!i.stops || i.trip_ids) return i;
    // At one moment, both the trip that ends there and the one that begins there count. Over a stretch of time, touching is not enough.
    const during = i.at === i.until ? trips.filter(t => t.started_at <= i.at && (!t.ended_at || t.ended_at >= i.at)) : trips.filter(t => t.started_at < i.until && (!t.ended_at || t.ended_at > i.at));
    return { ...i, trip_ids: during.filter(t => t.truck_id === i.truck_id).map(t => t.id) };
  });
}
/** By trip: what has to be looked at before it can close. */
export const stopping = (items: Item[]) => Map.groupBy(items.filter(i => i.stops).flatMap(i => (i.trip_ids ?? []).map(id => ({ id, text: i.text }))), i => i.id);
