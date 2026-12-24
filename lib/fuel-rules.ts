// Fuel by the mileage method, and the checks on a refill. No database, network or page code.
// Money is in paise; fuel is in thousandths, so grams of CNG or millilitres of diesel. Figures are rounded only when saved or shown.
import { rupees } from './read.ts';

/** What was known about a truck at the moment its fuel records begin. `price` is for one kg or litre; mileage is in metres for one. */
export type Start = { at: string; odometer_km: number; quantity_milli: number; full: boolean; price: number; rough_m_per_unit: number };
export type LedgerRefill = { id: number; at: string; quantity_milli: number; amount: number; odometer_km: number | null; full: boolean };
/** `odometer_km` is the reading at the end of the trip. */
export type LedgerTrip = { id: number; started_at: string; ended_at: string | null; odometer_km: number | null };
/** `real`: settled by a full refill. `estimated`: from average mileage, so it may change. `odometer`: its distance is not known.
 * `before`: it began before the starting point. The last two have no figure that can be shown for the trip alone. */
export type FuelState = 'real' | 'estimated' | 'odometer' | 'before';
type Used = { km: number; quantity: number; cost: number };

const STRETCHES = 5;
type Event = { at: string; order: number; odometer_km: number | null; refill?: LedgerRefill; begins?: LedgerTrip; ends?: LedgerTrip };

/** Shares every km and every kg between the trips, the time outside trips, and the tank.
 * Each stretch from one full refill to the next uses the mileage it really had, which spreads any gap by distance. */
export function ledger(start: Start, refills: LedgerRefill[], trips: LedgerTrip[]) {
  const counted = refills.filter(r => r.at > start.at); // an earlier one is already in the starting fuel
  const events: Event[] = counted.map(refill => ({ at: refill.at, order: 0, odometer_km: refill.odometer_km, refill }));
  for (const trip of [...trips].sort((a, b) => a.started_at.localeCompare(b.started_at) || (a.ended_at ?? '9').localeCompare(b.ended_at ?? '9'))) {
    if (trip.started_at >= start.at) events.push({ at: trip.started_at, order: 2, odometer_km: null, begins: trip });
    // On a shared minute, the last trip ends before the next begins.
    if (trip.ended_at && trip.ended_at >= start.at) events.push({ at: trip.ended_at, order: trip.ended_at === trip.started_at ? 3 : 1, odometer_km: trip.odometer_km, ends: trip });
  }
  events.sort((a, b) => a.at.localeCompare(b.at) || a.order - b.order);

  // Where the truck was at each event. A reading lower than an earlier one is not used.
  let reached = start.odometer_km;
  const placed = events.map(e => {
    const good = e.odometer_km !== null && e.odometer_km >= reached;
    if (good) reached = e.odometer_km!;
    return { ...e, good, km: reached };
  });

  const stretches: { from: number; to: number; km: number; mileage: number; quantity: number }[] = [];
  let full = start.full ? { index: -1, km: start.odometer_km } : null, bought = 0;
  placed.forEach((e, index) => {
    if (!e.refill) return;
    bought += e.refill.quantity_milli;
    if (!e.refill.full || !e.good || (full && e.km === full.km)) return;
    if (full) stretches.push({ from: full.index, to: index, km: e.km - full.km, quantity: bought, mileage: (e.km - full.km) / bought * 1000 });
    full = { index, km: e.km };
    bought = 0;
  });
  const rough = start.rough_m_per_unit / 1000, last = stretches.slice(-STRETCHES);
  const total = (key: 'km' | 'quantity') => last.reduce((sum, s) => sum + s[key], 0);
  const average = last.length ? total('km') / total('quantity') * 1000 : rough, settledTo = stretches.at(-1)?.to ?? -1;

  const blank = (state: FuelState): Used & { state: FuelState } => ({ km: 0, quantity: 0, cost: 0, state });
  const perTrip = new Map(trips.map(t => [t.id, blank(t.started_at < start.at ? 'before' : 'estimated')])), estimated = new Set<number>();
  const outside: Used = { km: 0, quantity: 0, cost: 0 };
  let current = trips.find(t => t.started_at < start.at && (!t.ended_at || t.ended_at >= start.at))?.id ?? null;
  let quantity = start.quantity_milli, value = quantity / 1000 * start.price, price = start.price, lowest = quantity;
  let at = start.odometer_km, readAt = start.at, unsure = false; // unsure: a trip ended without a reading, and none has come since
  let cheapest = price, dearest = price;

  placed.forEach((e, index) => {
    const stretch = stretches.find(s => index > s.from && index <= s.to), km = e.km - at;
    const used = km / (stretch?.mileage ?? (index > settledTo && stretches.length ? average : rough)) * 1000, cost = used / 1000 * price;
    const who = current === null ? outside : perTrip.get(current)!;
    who.km += km; who.quantity += used; who.cost += cost;
    if (!stretch && km > 0 && current !== null) estimated.add(current);
    quantity -= used; value -= cost; at = e.km; lowest = Math.min(lowest, quantity);
    if (e.good) { readAt = e.at; unsure = false; }

    if (e.refill) {
      const own = e.refill.amount / e.refill.quantity_milli * 1000;
      cheapest = Math.min(cheapest, own); dearest = Math.max(dearest, own);
      quantity += e.refill.quantity_milli; value += e.refill.amount;
      // An average lies between the prices paid. Outside them, the estimates have used more than the tank held.
      if (quantity > 500) price = Math.min(dearest, Math.max(cheapest, value / quantity * 1000));
    } else if (e.ends) {
      if (readAt !== e.at) { unsure = true; mark(e.ends.id); }
      if (current === e.ends.id) current = null;
    } else if (e.begins) {
      current = e.begins.id;
      if (unsure) mark(current);
    }
  });
  function mark(id: number) { const trip = perTrip.get(id)!; if (trip.state !== 'before') trip.state = 'odometer'; }
  for (const [id, trip] of perTrip) if (trip.state === 'estimated' && trip.km > 0 && !estimated.has(id)) trip.state = 'real';

  return {
    trips: perTrip, outside, tank: { quantity, value, price }, average, learned: last.length, lowest, odometer_km: at,
    bought: { quantity: counted.reduce((sum, r) => sum + r.quantity_milli, 0), value: counted.reduce((sum, r) => sum + r.amount, 0) },
    /** By refill: the mileage of the stretch that a full refill ended. */
    mileages: new Map(stretches.map(s => [placed[s.to]!.refill!.id, s.mileage]))
  };
}

const GAP = 10_00, PRICE_CHANGE = 0.15;
export type Odometer = { at: string; km: number };
/** Something about an entry that may be a mistake. `key` answers "save it anyway". */
export type Check = { key: string; text: string };
const km = (value: number) => `${value.toLocaleString('en-IN')} km`;
const day = (at: string) => new Date(at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });

/** Compares a reading with the others of the same truck: none before it may be higher, and none after it lower. */
export function odometerCheck(others: Odometer[], at: string, reading: number | null): Check | null {
  if (reading === null) return null;
  const before = others.filter(o => o.at <= at).sort((a, b) => b.km - a.km)[0], after = others.filter(o => o.at > at).sort((a, b) => a.km - b.km)[0];
  const say = (word: string, o: Odometer) => ({ key: 'odometerOk', text: `The odometer, ${km(reading)}, is ${word} than ${km(o.km)} on ${day(o.at)}.` });
  if (before && reading < before.km) return say('lower', before);
  return after && reading > after.km ? say('higher', after) : null;
}

type Entered = { at: string; quantity_milli: number; pump_amount: number; paid_amount: number; odometer_km: number | null };
/** `lastPrice` is the truck's last price for one kg or litre before this refill. `odometers` leaves out this refill's own. */
export function refillChecks(r: Entered, known: { unit: string; fullTank: number | null; lastPrice: number | null; odometers: Odometer[] }): Check[] {
  const price = r.pump_amount / r.quantity_milli * 1000, { unit, fullTank, lastPrice } = known, found: (Check | null)[] = [];
  if (Math.abs(r.pump_amount - r.paid_amount) > GAP) found.push({ key: 'gapOk', text: `The pump says ${rupees(r.pump_amount)} but ${rupees(r.paid_amount)} was paid.` });
  if (lastPrice && Math.abs(price - lastPrice) > lastPrice * PRICE_CHANGE + 1e-6)
    found.push({ key: 'priceOk', text: `The price is ${rupees(Math.round(price))} per ${unit}, far from the last one, ${rupees(Math.round(lastPrice))}.` });
  if (fullTank && r.quantity_milli > fullTank) found.push({ key: 'tankOk', text: `${r.quantity_milli / 1000} ${unit} is more than the full tank, ${fullTank / 1000} ${unit}.` });
  found.push(odometerCheck(known.odometers, r.at, r.odometer_km));
  return found.filter(c => c !== null);
}
