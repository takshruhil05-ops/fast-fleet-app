// The fuel each trip used and what it cost, by Tata's figure or by mileage, and the checks on a refill. No database, network or page code.
// Money is in paise; fuel is in thousandths, so grams of CNG or millilitres of diesel. Figures are rounded only when saved or shown.
import type { Limits } from './limit-rules.js';
import { rupees } from './read.ts';
import type { Use } from './tata-rules.ts';

/** What was known about a truck at the moment its fuel records begin. `price` is for one kg or litre; mileage is in metres for one. */
export type Start = { at: string; odometer_km: number; quantity_milli: number; full: boolean; price: number; rough_m_per_unit: number };
export type LedgerRefill = { id: number; at: string; quantity_milli: number; amount: number; odometer_km: number | null; full: boolean; detected?: boolean };
/** `odometer_km` is the reading at the end of the trip. `tata` is the fuel used by Tata's readings; without it the trip goes by mileage.
 * `mileage` is the live one, in km for one kg or litre, used in place of the rough figure. */
export type LedgerTrip = { id: number; started_at: string; ended_at: string | null; odometer_km: number | null; start_odometer_km?: number | null; tata?: Use | null; mileage?: number | null };
/** `real`: settled, by the real bills or by a full refill. `estimated`: it may still change. `odometer`: its distance is not known.
 * `before`: it began before the starting point. The last two have no figure of their own. */
export type FuelState = 'real' | 'estimated' | 'odometer' | 'before';
type Used = { km: number; quantity: number; cost: number };
/** `distance` is false when `km` is not all of the trip's own. */
export type TripFuel = Used & { state: FuelState; by: 'tata' | 'mileage'; distance: boolean };

const STRETCHES = 5;
type Event = { at: string; order: number; odometer_km: number | null; refill?: LedgerRefill; begins?: LedgerTrip; ends?: LedgerTrip };

/** Shares every km and every kg between the trips, the time outside trips, and the tank.
 * Each stretch from one full refill to the next uses the mileage it really had, which spreads any gap by distance. */
export function ledger(start: Start, refills: LedgerRefill[], trips: LedgerTrip[]) {
  const counted = refills.filter(r => r.at > start.at); // an earlier one is already in the starting fuel
  const events: Event[] = counted.map(refill => ({ at: refill.at, order: 0, odometer_km: refill.odometer_km, refill }));
  for (const trip of [...trips].sort((a, b) => a.started_at.localeCompare(b.started_at) || (a.ended_at ?? '9').localeCompare(b.ended_at ?? '9'))) {
    if (trip.started_at >= start.at) events.push({ at: trip.started_at, order: 2, odometer_km: trip.start_odometer_km ?? null, begins: trip });
    // On a shared minute, the last trip ends before the next begins.
    if (trip.ended_at && trip.ended_at >= start.at) events.push({ at: trip.ended_at, order: trip.ended_at === trip.started_at ? 3 : 1, odometer_km: trip.odometer_km, ends: trip });
  }
  events.sort((a, b) => a.at.localeCompare(b.at) || a.order - b.order);

  // Where the truck was at each event. Events in the same minute share a reading, and one lower than an earlier one is not used.
  const readings = new Map([[start.at, start.odometer_km]]);
  for (const e of events) if (e.odometer_km !== null) readings.set(e.at, Math.max(e.odometer_km, readings.get(e.at) ?? 0));
  let reached = start.odometer_km;
  const placed = events.map(e => {
    const reading = readings.get(e.at), good = reading !== undefined && reading >= reached;
    if (good) reached = reading;
    return { ...e, good, km: reached };
  });

  const stretches: { from: number; to: number; km: number; mileage: number; quantity: number; sure: boolean }[] = [];
  let full = start.full ? { index: -1, km: start.odometer_km } : null, bought = 0, sure = true;
  placed.forEach((e, index) => {
    if (!e.refill) return;
    bought += e.refill.quantity_milli;
    if (e.refill.detected) sure = false;
    if (!e.refill.full || !e.good || (full && e.km === full.km)) return;
    if (full) stretches.push({ from: full.index, to: index, km: e.km - full.km, quantity: bought, sure, mileage: (e.km - full.km) / bought * 1000 });
    full = { index, km: e.km };
    bought = 0; sure = true;
  });
  const rough = start.rough_m_per_unit / 1000, last = stretches.slice(-STRETCHES);
  const total = (key: 'km' | 'quantity') => last.reduce((sum, s) => sum + s[key], 0);
  const average = last.length ? total('km') / total('quantity') * 1000 : rough;
  /** The mileage at an event. Before the first full refill it is the first real one, so later refills leave those trips alone. */
  const mileageAt = (index: number, trip?: LedgerTrip) => !stretches.length ? trip?.mileage ?? rough : stretches.find(s => index > s.from && index <= s.to)?.mileage ?? (index <= (stretches[0]?.from ?? -1) ? stretches[0]!.mileage : average);
  const settled = (index: number) => stretches.some(s => s.sure && index > s.from && index <= s.to);

  const fresh = (t: LedgerTrip): TripFuel => ({
    km: 0, quantity: 0, cost: 0, distance: true, by: t.tata && t.started_at >= start.at ? 'tata' : 'mileage',
    state: t.started_at < start.at ? 'before' : t.tata && !t.tata.estimated ? 'real' : 'estimated'
  });
  const byId = new Map(trips.map(t => [t.id, t])), perTrip = new Map(trips.map(t => [t.id, fresh(t)])), estimated = new Set<number>();
  const outside: Used = { km: 0, quantity: 0, cost: 0 }, idle: { at: string; cost: number }[] = [];
  let current = trips.find(t => t.started_at < start.at && (!t.ended_at || t.ended_at >= start.at))?.id ?? null;
  let quantity = start.quantity_milli, value = quantity / 1000 * start.price, price = start.price, shortSince: string | null = null;
  let at = start.odometer_km;
  // Since the last reading: a trip ended, or a refill was made, at a distance that is not known.
  let unsureTrip = false, unsureRefill = false;
  let cheapest = price, dearest = price, part = 0, atFirstFull: number | null = null;

  placed.forEach((e, index) => {
    const trip = current === null ? null : perTrip.get(current)!, facts = current === null ? undefined : byId.get(current), who = trip ?? outside, km = e.km - at;
    // Tata's figure comes in parts, one up to each refill and one up to the end.
    const used = trip?.by === 'tata' ? facts!.tata!.parts[part++] ?? 0 : km / mileageAt(index, facts) * 1000, cost = used / 1000 * price;
    who.km += km; who.quantity += used; who.cost += cost;
    if (!trip && cost) idle.push({ at: e.at, cost });
    // Without the refill's place, how much was used at the old price is not known.
    if ((!settled(index) || unsureRefill) && km > 0 && current !== null) estimated.add(current);
    quantity -= used; value -= cost; at = e.km;
    if (quantity < -1) shortSince ??= e.at;
    if (e.good) unsureTrip = unsureRefill = false;

    if (e.refill) {
      if (!e.good) unsureRefill = true;
      const own = priceOf(e.refill.amount, e.refill.quantity_milli);
      cheapest = Math.min(cheapest, own); dearest = Math.max(dearest, own);
      quantity += e.refill.quantity_milli; value += e.refill.amount;
      if (e.refill.full && e.good) atFirstFull ??= quantity;
      // An average lies between the prices paid. Outside them, the estimates have used more than the tank held.
      if (quantity > 500) price = Math.min(dearest, Math.max(cheapest, priceOf(value, quantity)));
    } else if (e.ends) {
      if (!e.good) { unsureTrip = true; mark(e.ends.id); }
      if (current === e.ends.id) current = null;
    } else if (e.begins) {
      current = e.begins.id;
      part = 0;
      if (unsureTrip) mark(current);
    }
  });
  function mark(id: number) { const trip = perTrip.get(id)!; trip.distance = false; if (trip.state !== 'before' && trip.by === 'mileage') trip.state = 'odometer'; }
  for (const [id, trip] of perTrip) if (trip.by === 'mileage' && trip.state === 'estimated' && trip.km > 0 && !estimated.has(id)) trip.state = 'real';

  return {
    trips: perTrip, outside,
    /** The cost of the fuel used outside trips, each part at the time of the reading that showed it. */
    idle,
    tank: { quantity, value, price },
    /** What the tank held by these figures right after the first full refill. */
    atFirstFull: atFirstFull as number | null, average, learned: last.length, odometer_km: at,
    /** When more was first used than the tank held. Anything under a gram is only rounding. */
    shortSince,
    bought: { quantity: counted.reduce((sum, r) => sum + r.quantity_milli, 0), value: counted.reduce((sum, r) => sum + r.amount, 0) },
    /** By refill: the mileage of the stretch that a full refill ended. */
    mileages: new Map(stretches.map(s => [placed[s.to]!.refill!.id, s.mileage])),
    /** From one full refill to the next, with the average of up to five stretches before it. */
    stretches: stretches.map((s, i) => {
      const earlier = stretches.slice(Math.max(0, i - STRETCHES), i), sum = (key: 'km' | 'quantity') => earlier.reduce((all, e) => all + e[key], 0);
      return { refill: placed[s.to]!.refill!.id, from: placed[s.from]?.at ?? start.at, to: placed[s.to]!.at, km: s.km, quantity: s.quantity, sure: s.sure, usual: earlier.length ? sum('km') / sum('quantity') * 1000 : null };
    })
  };
}

/** How far off a starting fuel figure may be, as a share of the full tank. Less than that, a rough mileage can explain. */
const START_OFF = 0.1;
/** What must have been in the tank at the start for the first full refill to fill it, or null when the figure entered fits, or no figure would. */
export function startSeen(start: Start, { atFirstFull }: ReturnType<typeof ledger>, fullTank: number | null) {
  if (start.full || atFirstFull === null || !fullTank) return null;
  const seen = start.quantity_milli + fullTank - atFirstFull;
  return seen < 0 || seen > fullTank || Math.abs(seen - start.quantity_milli) <= fullTank * START_OFF ? null : seen;
}

/** The balance in whole grams and paise. Each trip is rounded as it is on its own page, so the lines add up exactly. */
export function balanceOf(start: Start, { trips, outside, bought }: ReturnType<typeof ledger>) {
  const used = { quantity: 0, value: 0 }, other = { quantity: Math.round(outside.quantity), value: Math.round(outside.cost) };
  for (const trip of trips.values()) { used.quantity += Math.round(trip.quantity); used.value += Math.round(trip.cost); }
  const begun = { quantity: start.quantity_milli, value: Math.round(start.quantity_milli * start.price / 1000) };
  const left = (key: 'quantity' | 'value') => begun[key] + bought[key] - used[key] - other[key];
  return { start: begun, bought, trips: used, outside: other, left: { quantity: left('quantity'), value: left('value') } };
}

/** The price of one kg or litre. */
export const priceOf = (amount: number, milli: number) => amount / milli * 1000;

export type Odometer = { at: string; km: number };
/** Something about an entry that may be a mistake. `key` answers "save it anyway". */
export type Check = { key: 'gapOk' | 'priceOk' | 'tankOk' | 'odometerOk'; figures: number[]; text: string };
const km = (value: number) => `${value.toLocaleString('en-IN')} km`;
export const sayDay = (at: string) => new Date(at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });

/** Compares a reading with the others of the same truck: none before it may be higher, and none after it lower. */
export function odometerCheck(others: Odometer[], at: string, reading: number | null): Check | null {
  if (reading === null) return null;
  const before = others.filter(o => o.at <= at).sort((a, b) => b.km - a.km)[0], after = others.filter(o => o.at > at).sort((a, b) => a.km - b.km)[0];
  const say = (word: string, o: Odometer): Check => ({ key: 'odometerOk', figures: [reading, o.km], text: `Odometer ${km(reading)} is ${word} than ${km(o.km)} on ${sayDay(o.at)}.` });
  if (before && reading < before.km) return say('lower', before);
  return after && reading > after.km ? say('higher', after) : null;
}

type Entered = { at: string; quantity_milli: number; pump_amount: number; paid_amount: number; odometer_km: number | null };
/** `lastPrice` is the truck's last price for one kg or litre before this refill. `odometers` leaves out this refill's own. */
export function refillChecks(r: Entered, known: { unit: string; fullTank: number | null; lastPrice: number | null; odometers: Odometer[]; limits: Pick<Limits, 'pumpGap' | 'pricePercent'> }): Check[] {
  const price = priceOf(r.pump_amount, r.quantity_milli), { unit, fullTank, lastPrice, limits } = known, found: (Check | null)[] = [];
  if (Math.abs(r.pump_amount - r.paid_amount) > limits.pumpGap * 100) found.push({ key: 'gapOk', figures: [r.pump_amount, r.paid_amount], text: `Pump ${rupees(r.pump_amount)}, paid ${rupees(r.paid_amount)}.` });
  if (lastPrice && Math.abs(price - lastPrice) > lastPrice * limits.pricePercent / 100 + 1e-6)
    found.push({ key: 'priceOk', figures: [Math.round(price), Math.round(lastPrice)], text: `${rupees(Math.round(price))} per ${unit}, last time ${rupees(Math.round(lastPrice))}.` });
  if (fullTank && r.quantity_milli > fullTank) found.push({ key: 'tankOk', figures: [r.quantity_milli, fullTank], text: `${r.quantity_milli / 1000} ${unit} is more than the full tank, ${fullTank / 1000} ${unit}.` });
  found.push(odometerCheck(known.odometers, r.at, r.odometer_km));
  return found.filter(c => c !== null);
}
