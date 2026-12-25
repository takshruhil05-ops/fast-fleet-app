// What Tata's gauge and odometer say about a truck: its fuel level, its refills, and the fuel a trip used. No database, network or page code.
// Times are in milliseconds, fuel in thousandths (grams or millilitres), and the gauge in percent.
import { USUAL, type Limits } from './limit-rules.js';

const MIN = 60_000, HOUR = 60 * MIN;
/** The fixed limits of these rules. Those the owner can change are in `limit-rules.js`. */
const FIXED = { windowMinutes: 15, gapMinutes: 30, liveKm: 500, liveFromKm: 100 };

/** `seen` is when Tata last sent this same reading. A parked truck can repeat one for hours. */
export type Reading = {
  id: number; at: number; received: number; seen: number; percent: number | null; capacity: number | null; odometer_km: number | null; ignition: boolean | null; speed: number | null;
};
export type Gauged = Reading & { percent: number };
/** A refill that a person entered. */
export type Bill = { id: number; at: number; quantity_milli: number };
/** A refill as the gauge saw it: the last reading before it and the first one after. */
export type Rise = { before: Gauged; after: Gauged; percent: number };
/** Fuel used on a trip: up to its first refill, then up to each next one, then to its end. */
export type Use = { parts: number[]; estimated: boolean };

const NO_DATA = [65000, 55555, 1500, 0];
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const amount = (value: unknown) => NO_DATA.includes(value as number) ? null : number(value);
const plate = (value: unknown) => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** One truck from Tata's reply, or null when it names no truck or has no usable time. Tata's times are in UTC. */
export function parseReading(sent: Record<string, unknown>, received: number) {
  const registration = plate(sent.registrationNumber), time = String(sent.eventDateTime ?? '').match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d{1,3})?\d*Z?$/);
  const at = time ? Date.parse(`${time[1]}${time[2] ?? ''}Z`) : NaN, odometer = number(sent.odometer);
  if (!registration || Number.isNaN(at) || at > received + HOUR) return null;
  return {
    registration, at, odometer_km: odometer && odometer < 5e6 ? Math.round(odometer) : null, level: amount(sent.primaryFuelLevel), capacity: amount(sent.primaryFuelTankCapacity),
    ignition: typeof sent.ignitionOn === 'boolean' ? sent.ignitionOn : null, speed: number(sent.speed)
  };
}
/** The level is a gauge in steps of 0.4% of the capacity, not kilograms. */
export function gaugePercent(level: number | null, capacity: number | null) {
  const percent = level && capacity ? level / capacity * 100 : null;
  return percent !== null && percent <= 105 ? percent : null;
}

export const median = (list: number[]) => {
  const s = [...list].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const stopped = (r: Reading) => r.ignition === false || r.speed === 0;
/** A parked reading holds until it was last seen, but never past the next one. */
const settleTimes = (rows: Reading[]) => rows.map((r, i) => ({ ...r, until: r.ignition === false && !r.speed ? Math.max(r.at, Math.min(r.seen, rows[i + 1]?.at ?? Infinity)) : r.at }));
export type Timed = ReturnType<typeof settleTimes>[number];
const away = (r: Timed, t: number) => t < r.at ? r.at - t : Math.max(0, t - r.until);

/** Drops a single wild reading that jumps away and straight back. */
const steady = <T extends Gauged>(rows: T[]) => rows.filter((r, i) => {
  const a = rows[i - 1], b = rows[i + 1];
  return !(a && b && Math.abs(r.percent - a.percent) > 5 && Math.abs(r.percent - b.percent) > 5 && Math.abs(a.percent - b.percent) < 3);
});
const drove = (e: Rise) => e.after.odometer_km !== null && e.before.odometer_km !== null ? e.after.odometer_km - e.before.odometer_km : 0;
/** Up while the truck was being driven: more likely a closed cylinder that was opened than a pump. After a gap in the readings nobody can say, so that is a refill. */
export const whileDriving = (e: Rise) => e.after.at - e.before.at <= FIXED.gapMinutes * MIN && drove(e) >= 1 && (e.after.at - e.before.at) / MIN - (drove(e) - 1) / 55 * 60 < 4;

/** One new reading could be a glitch, so it waits for a second one, or for a parked reading to hold for ten minutes. */
export const isHeld = (rows: Gauged[], i: number) => i < rows.length - 1 || rows[i]!.seen - rows[i]!.received >= 10 * MIN;

export function findRises<T extends Gauged>(rows: T[], least: number) {
  const found: { from: number; to: number }[] = [], close = 20 * MIN;
  for (let i = 1; i < rows.length; i++) {
    if (rows[i]!.percent - rows[i - 1]!.percent < 1.5) continue;
    const from = i - 1, last = found.at(-1);
    while (i + 1 < rows.length && rows[i + 1]!.percent - rows[i]!.percent >= 0.4) i++;
    const paused = last && rows[from]!.at - rows[last.to]!.at <= close && Math.abs((rows[from]!.odometer_km ?? 0) - (rows[last.to]!.odometer_km ?? 0)) <= 2;
    if (paused) last.to = i; else found.push({ from, to: i });
  }
  return found.filter(f => isHeld(rows, f.to))
    .map((f): Rise => ({ before: rows[f.from]!, after: rows[f.to]!, percent: rows[f.to]!.percent - rows[f.from]!.percent })).filter(e => e.percent >= least);
}

/** The last driving up to a time that readings followed closely, with the first reading it needed. */
function watchedDriving(gauge: Gauged[], until: number) {
  let km = 0, fall = 0, i = gauge.findLastIndex(r => r.at <= until);
  for (; i > 0 && km < FIXED.liveKm; i--) {
    const a = gauge[i - 1]!, b = gauge[i]!, down = a.percent - b.percent;
    if (a.odometer_km === null || b.odometer_km === null || b.odometer_km < a.odometer_km || b.at - a.at > HOUR || down <= -1.5) continue;
    km += b.odometer_km - a.odometer_km; fall += down;
  }
  return { km, fall, from: gauge[Math.max(0, i)]?.at ?? until };
}

const MATCH = 45 * MIN;
const offBy = (e: Rise, t: number) => t < e.before.at ? e.before.at - t : Math.max(0, t - e.after.at);
/** Whether a refill entered for this time is the one the gauge saw. */
export const sameRefill = (e: Rise, t: number) => offBy(e, t) <= MATCH;
function pair(bills: Bill[], rises: Rise[]) {
  const pairs = bills.flatMap(b => rises.filter(e => sameRefill(e, b.at)).map(e => ({ b, e, off: offBy(e, b.at) }))).sort((x, y) => x.off - y.off);
  const byBill = new Map<number, Rise>(), taken = new Set<Rise>();
  for (const { b, e } of pairs) if (!byBill.has(b.id) && !taken.has(e)) { byBill.set(b.id, e); taken.add(e); }
  // A bill left over is a second slip for the same fill.
  for (const { b, e } of pairs) if (!byBill.has(b.id)) byBill.set(b.id, e);
  return { byBill, free: rises.filter(e => !taken.has(e)) };
}

/** `counts` says whether a rise at that time, with no bill, counts as a refill: only while the truck relies on Tata.
 * `opened` holds the time of the last reading before each rise that was surely a closed cylinder being opened, so no fuel went in unless a bill says so. */
type Facts = { rows: Reading[]; bills: Bill[]; fuel: 'CNG' | 'Diesel'; fullTank: number | null; counts: (at: number) => boolean; limits?: Limits; opened?: ReadonlySet<number> };

/** Everything the readings of one truck say, next to the refills entered for it. `rows` and `bills` are in order of time. */
export function watchGauge({ rows: sent, bills, fuel, fullTank, counts, limits = USUAL, opened }: Facts) {
  const rows = settleTimes(sent), gauge = steady(rows.filter((r): r is Timed & Gauged => r.percent !== null)), last = gauge.at(-1);
  const capacity = last?.capacity ?? null, rises = findRises(gauge, limits.refillRise), { byBill, free } = pair(bills, rises);
  // Until a real bill sets the scale: the full tank from Settings, or Tata's cylinder litres, which hold about 0.16 kg of CNG each.
  const full = fullTank ?? (capacity && capacity * (fuel === 'CNG' ? 160 : 1000)), guess = full && full / 100;

  // The rise at a refill can be compared with its bill only if the truck stood still between the two readings.
  const riseOf = (b: Bill) => { const e = byBill.get(b.id); return e && drove(e) <= 2 ? e.percent : null; };
  const learnedFrom: { at: number; scale: number }[] = [];
  const latest = (until: number) => { const five = learnedFrom.filter(l => l.at <= until).slice(-5); return five.length ? median(five.map(l => l.scale)) : null; };
  const before = new Map<number, number | null>(); // the scale known when each bill came, which never includes that bill
  /** All the slips for the fill a bill belongs to. */
  const slipsOf = (b: Bill) => byBill.has(b.id) ? bills.filter(other => byBill.get(other.id) === byBill.get(b.id)) : [b];
  const billed = (b: Bill) => slipsOf(b).reduce((sum, s) => sum + s.quantity_milli, 0);
  const within = (a: number, b: number, part: number) => Math.abs(a / b - 1) <= part;
  let doubted: { at: number; scale: number } | null = null; // the last bill that did not fit the scale
  for (const b of bills) {
    const known = latest(b.at), rise = riseOf(b), usual = known ?? guess;
    before.set(b.id, known);
    if (rise === null || rise < 15 || !usual || slipsOf(b).at(-1) !== b) continue;
    const found = { at: b.at, scale: billed(b) / rise };
    if (within(found.scale, usual, known ? 0.25 : 0.4)) { learnedFrom.push(found); doubted = null; continue; }
    // Two later bills that agree outweigh a scale that rests on one or two, which was then set by a wrong bill.
    if (doubted && learnedFrom.length < 3 && guess && within(found.scale, guess, 0.4) && within(found.scale, doubted.scale, 0.1)) { learnedFrom.splice(0, Infinity, doubted, found); doubted = null; }
    else doubted = found;
  }
  const learned = learnedFrom.length > 0;
  /** The fuel in 1% of the gauge at a time, so that a later bill does not change an earlier trip. */
  const scaleAt = (t: number) => latest(t) ?? learnedFrom[0]?.scale ?? guess;

  const noFuel = (e: Rise) => whileDriving(e) || Boolean(opened?.has(e.before.at));
  const moving = free.filter(e => noFuel(e) && counts(e.after.at));
  const detected = free.filter(e => !noFuel(e) && counts(e.after.at)).map(e => ({ rise: e, at: e.after.at, odometer_km: e.after.odometer_km ?? e.before.odometer_km, quantity_milli: Math.round(e.percent * (scaleAt(e.after.at) ?? 0)) }));
  // Every refill, and the time around it when the level is not to be read.
  const fillings = [
    ...bills.map(b => { const rise = byBill.get(b.id); return { at: b.at, quantity: b.quantity_milli, rise, detected: false, began: rise?.before.at ?? b.at - 20 * MIN, ended: rise?.after.at ?? b.at + 5 * MIN }; }),
    ...detected.map(d => ({ at: d.at, quantity: d.quantity_milli, rise: d.rise, detected: true, began: d.rise.before.at, ended: d.rise.after.at }))
  ].sort((a, b) => a.at - b.at);

  const middle = (near: (Timed & Gauged)[]) => { const still = near.filter(stopped); return median((still.length ? still : near).map(r => r.percent)); };
  function stoodStill(t: number) {
    const prev = rows.findLast(r => r.at <= t && r.odometer_km !== null), next = rows.find(r => r.at > t && r.odometer_km !== null);
    return Boolean(prev && next && Math.abs(next.odometer_km! - prev.odometer_km!) <= 1);
  }
  /** The gauge at a moment: the middle of the readings around it, never across a refill. Null when none is near enough. */
  function percentAt(t: number) {
    let from = -Infinity, to = Infinity;
    for (const f of fillings) if (f.at <= t) from = Math.max(from, f.ended); else to = Math.min(to, f.began);
    const usable = gauge.filter(r => r.at >= from && r.at <= to), window = FIXED.windowMinutes * MIN, close = usable.filter(r => away(r, t) <= window);
    if (close.length) return middle(close);
    const prev = usable.findLast(r => r.at <= t), next = usable.find(r => r.at > t), nearest = prev && next ? (away(prev, t) <= away(next, t) ? prev : next) : prev ?? next;
    if (!nearest || (away(nearest, t) > FIXED.gapMinutes * MIN && !stoodStill(t))) return null;
    return middle(usable.filter(r => (r.at <= t) === (nearest.at <= t) && Math.abs(r.at - nearest.at) <= window));
  }

  /** Fuel used between two moments, or null when the readings cannot tell. Refills belong to it as they do in the ledger: after the start, up to the end. */
  function useOf(start: number, end: number): Use | null {
    const first = percentAt(start), final = percentAt(end), scale = scaleAt(end), filled = fillings.filter(f => f.at > start && f.at <= end);
    if (first === null || final === null || !scale) return null;
    const total = first * scale + filled.reduce((sum, f) => sum + f.quantity, 0) - final * scale;
    if (total < -1000) return null; // more fuel than was ever filled: something is missing
    const parts: number[] = [];
    let left = Math.max(0, total), level = first * scale, from = start, rise: Rise | undefined;
    for (const f of filled) {
      // Without a reading before the refill, the fuel is shared by time. Only its price depends on this.
      const used = f.rise && f.rise === rise ? 0 : f.rise ? level - f.rise.before.percent * scale : total * (f.at - from) / (end - start), part = Math.min(left, Math.max(0, used));
      parts.push(part);
      left -= part; level += f.quantity - part; from = f.at; rise = f.rise;
    }
    return { parts: [...parts, left], estimated: !learned || filled.some(f => f.detected) || moving.some(e => e.after.at > start && e.after.at <= end) };
  }

  /** The mileage over the last driving that was watched, up to a time, in km for one kg or litre. Null until enough was driven.
   * Leaves out refills, and gaps of more than an hour, because a refill could hide in one. */
  function live(until = Infinity) {
    const { km, fall } = watchedDriving(gauge, until), scale = scaleAt(until);
    return scale && km >= FIXED.liveFromKm && fall > 0 ? { km, mileage: km / (fall * scale) * 1000, estimated: !learned } : null;
  }

  function odometerAt(t: number) {
    const known = rows.filter(r => r.odometer_km !== null), nearest = known.reduce<Timed | null>((best, r) => best && away(best, t) <= away(r, t) ? best : r, null);
    return nearest && (away(nearest, t) <= 20 * MIN || stoodStill(t)) ? nearest.odometer_km : null;
  }

  /** Says how a bill disagrees with the gauge, or null when it does not. `more`: more was billed than went in. */
  function check(b: Bill, unit: string): { more: boolean; figures: number[]; text: string } | null {
    const kilos = (milli: number) => `${(milli / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} ${unit}`, known = before.get(b.id), scale = known ?? guess, rise = riseOf(b), quantity = billed(b);
    if (!scale) return null;
    if (rise !== null) {
      const shown = rise * scale, off = (shown / quantity - 1) * 100, limit = known ? limits.billPercent : limits.firstBillPercent, figures = [quantity, Math.round(shown / 100)];
      if (off < -limit) return { more: true, figures, text: `${kilos(quantity)} billed, but only about ${kilos(shown)} went in. Possible cause: wrong bill or wrong entry.` };
      return off > limit ? { more: false, figures, text: `${kilos(quantity)} entered, but about ${kilos(shown)} went in. Possible cause: wrong entry or closed cylinder.` } : null;
    }
    const near = (r: Timed) => away(r, b.at) <= MATCH, seen = !byBill.has(b.id) && b.quantity_milli > scale * limits.refillRise * 2
      && gauge.some(r => r.at <= b.at && near(r)) && gauge.some(r => r.at > b.at && near(r)) && Math.max(last!.at, last!.until) >= b.at + MATCH;
    return seen ? { more: true, figures: [b.quantity_milli], text: `${kilos(b.quantity_milli)} entered, but fuel did not rise. Possible cause: wrong amount, time or bill.` } : null;
  }

  return {
    /** Every reading with a level, without wild ones. */
    rows: gauge as Gauged[],
    /** By refill entered: what the gauge saw of it. */
    seen: byBill as ReadonlyMap<number, Rise>, scaleAt, learned, detected, moving, percentAt, useOf, live, odometerAt, check, last: rows.at(-1) ?? null,
    level: last ? { at: last.at, percent: last.percent, quantity_milli: guess === null ? null : Math.round(last.percent * scaleAt(last.at)!) } : null
  };
}

/** Which old readings to keep: one an hour, all that decide the level at these moments or at a refill, and the driving that the mileage at the times in `learned` came from. */
export function keepers(sent: Reading[], moments: number[], learned: number[], refillRise = USUAL.refillRise) {
  const rows = settleTimes(sent), gauge = steady(rows.filter((r): r is Timed & Gauged => r.percent !== null)), good = new Set(gauge.map(r => r.id));
  const kept = new Set<number>(), hours = new Set<number>(), window = FIXED.windowMinutes * MIN;
  for (const r of gauge) { const hour = Math.floor(r.at / HOUR); if (!hours.has(hour)) { hours.add(hour); kept.add(r.id); } }
  const around = [...moments, ...findRises(gauge, refillRise).flatMap(e => [e.before.at, e.after.at])];
  for (const t of around) {
    const prev = rows.findLast(r => r.at <= t && good.has(r.id)), next = rows.find(r => r.at > t && good.has(r.id));
    for (const r of rows) if (away(r, t) <= HOUR || [prev, next].some(n => n && Math.abs(r.at - n.at) <= window)) kept.add(r.id);
  }
  for (const until of learned) { const { from } = watchedDriving(gauge, until); for (const r of rows) if (r.at >= from && r.at <= until) kept.add(r.id); }
  // With readings left out, a slow rise can look like a sudden one. Those are kept whole.
  const real = findRises(gauge, refillRise), known = (e: Rise) => real.some(r => r.before.at <= e.after.at && r.after.at >= e.before.at);
  for (let more = true; more;) {
    more = false;
    for (const e of findRises(gauge.filter(r => kept.has(r.id)), refillRise)) if (!known(e))
      for (const r of gauge) if (r.at > e.before.at && r.at < e.after.at && !kept.has(r.id)) { kept.add(r.id); more = true; }
  }
  return kept;
}
