// Fuel that may be lost: what the gauge and odometer show that driving does not explain. No database, network or page code.
// Times are in milliseconds, fuel in thousandths (grams or millilitres), and the gauge in percent.
import type { Limits } from './limit-rules.js';
import { findRises, isHeld, median, whileDriving, type Gauged, type Reading, type Rise, type Timed } from './tata-rules.ts';

const MIN = 60_000, HOUR = 60 * MIN;
type Row = Gauged & { odometer_km: number };
type Span = { from: number; to: number; km: number; milli: number; percent: number };
/** `loss`: fell more than distance and idling explain; all that is gone from a parked truck, only the extra part from a driven one. `fast`: fell `times` as fast as usual since the last refill.
 * `rise`: went up with no fuel bought, while driving or at a stop; `sure` when the truck's usual use is known well enough to say so. */
export type GaugeAlert = Span & { kind: 'loss' | 'fast' | 'rise'; times: number; moving: boolean; sure: boolean };
/** What an engine burns in an hour of standing, in thousandths. */
const IDLING = 1500;
/** Gas cools for an hour after filling, and the gauge sinks by itself by up to this much. */
const COOLING = 6;
/** The least rise worth a look. Below the limit for a refill, only a rise that cannot be one is told. */
const LEAST_RISE = 3;

const kmOf = (a: Row, b: Row) => Math.max(0, b.odometer_km - a.odometer_km);
/** Distance over pace. Without a known pace, any driving explains everything. */
const driven = (km: number, pace: number) => km ? km / pace : 0;
const engineHours = (a: Row, b: Row) => a.ignition && b.at - a.at < HOUR ? (b.at - a.at) / HOUR : 0;

/** The truck's own mileage in km for 1% of the gauge, over the last `reach` km that readings followed closely. Losses are taken out of it. */
function ownMileage(rows: Row[], reach = 500) {
  const km = [0], fall = [0], skipped = new Set<number>();
  const build = (from: number) => {
    for (let i = from; i < rows.length; i++) {
      const a = rows[i - 1]!, b = rows[i]!, far = b.odometer_km - a.odometer_km, down = a.percent - b.percent;
      const use = !skipped.has(i) && far >= 0 && b.at - a.at <= HOUR && down > -1.5;
      km[i] = km[i - 1]! + (use ? far : 0); fall[i] = fall[i - 1]! + (use ? down : 0);
    }
  };
  build(1);
  return {
    skip(from: number, to: number) { for (let i = from + 1; i <= to; i++) skipped.add(i); build(from + 1); },
    /** Uses only readings up to that one, so a loss never lowers the mileage it is judged by. */
    at(i: number) {
      let low = 0, high = i;
      while (low < high) { const middle = (low + high + 1) >> 1; if (km[middle]! <= km[i]! - reach) low = middle; else high = middle - 1; }
      const far = km[i]! - km[low]!, down = fall[i]! - fall[low]!;
      return far >= 300 && down > 0 ? far / down : null;
    }
  };
}

type Pace = { least: number; roughAt: (r: Row) => number; idleAt: (r: Row) => number };
type Loss = { before: Row; after: Row; drop: number; extra: number };
/** Falls with too little distance or engine time to explain them. `extra` is the part not explained.
 * With `own`, the truck's own mileage replaces the rough one, but stays within 25% of it, so fuel taken a little at a time cannot become usual. */
function findLosses(rows: Row[], refills: Rise[], { least, roughAt, idleAt }: Pace, own?: ReturnType<typeof ownMileage>) {
  const found: Loss[] = [];
  let a = 0, engine = 0, known = -1, pace = 0, idling = 0, cooling = 0;
  function judgeFrom(index: number) {
    if (known === index) return;
    known = index;
    const r = rows[index]!, rough = roughAt(r), real = own?.at(index);
    pace = real ? Math.min(rough * 1.25, Math.max(rough * 0.75, real)) : rough;
    idling = idleAt(r);
    cooling = refills.some(f => r.at >= f.before.at && r.at <= f.after.at + HOUR) ? COOLING : 0;
  }
  for (let j = 1; j < rows.length; j++) {
    const p = rows[j - 1]!, r = rows[j]!;
    if (r.odometer_km - rows[a]!.odometer_km > 2) { a = j - 1; engine = 0; }
    engine += engineHours(p, r);
    if (r.percent >= rows[a]!.percent) { a = j; engine = 0; continue; }
    judgeFrom(a);
    const missing = (to: number) => rows[a]!.percent - rows[to]!.percent - driven(kmOf(rows[a]!, rows[to]!), pace) - engine * idling - cooling;
    if (missing(j) < least) continue;
    let k = j, b = a;
    while (k + 1 < rows.length && rows[k]!.percent - rows[k + 1]!.percent >= 1.5) k++;
    while (b + 1 < k && rows[a]!.percent - rows[b + 1]!.percent < 1.5) b++; // when it really began to fall
    const drop = rows[b]!.percent - rows[k]!.percent;
    if (isHeld(rows, k)) found.push({ before: rows[b]!, after: rows[k]!, drop, extra: Math.min(drop, missing(k)) });
    own?.skip(a, k);
    a = j = k; engine = 0;
  }
  return found;
}

type Stretch = { start: Row; end: Row; next: Rise | null; drop: number; km: number; lost: number; times: number };
/** The gauge shows the pressure of the OPEN cylinders only. With some shut it falls faster for the same distance, and opening a full one lifts it with no fuel bought.
 * Compares each stretch between two rises with the truck's usual use, and names the rises that were no refill. */
function closedCylinders(rows: Row[], rises: Rise[], losses: Loss[], { roughAt, idleAt }: Pace, limit: number) {
  const place = new Map(rows.map((r, i) => [r.id, i])), stretches: Stretch[] = [];
  let begin = 0;
  for (const next of [...rises, null]) {
    const end = next ? place.get(next.before.id)! : rows.length - 1;
    let a = begin;
    if (begin) while (a < end && rows[a]!.at < rows[begin]!.at + HOUR) a++; // warm gas is still cooling
    if (a < end) {
      const start = rows[a]!, last = rows[end]!, km = kmOf(start, last);
      let engine = 0;
      for (let i = a + 1; i <= end; i++) if (rows[i]!.odometer_km === rows[i - 1]!.odometer_km) engine += engineHours(rows[i - 1]!, rows[i]!);
      const lost = losses.filter(l => l.before.at >= start.at && l.after.at <= last.at).reduce((sum, l) => sum + l.drop, 0);
      if (km > 0) stretches.push({ start, end: last, next, km, lost, times: 0, drop: start.percent - last.percent - lost - engine * idleAt(start) });
    }
    if (next) begin = place.get(next.after.id)!;
  }
  const good = stretches.filter(s => s.drop >= 20), learned = good.length >= 3, usual = learned ? median(good.map(s => s.km / s.drop)) : null;
  for (const s of stretches) s.times = s.drop / driven(s.km, usual ?? roughAt(s.start));
  /** Counted as a refill, the truck used far too much; counted as none, the distance fits. */
  const noRefill = new Map(stretches.filter(s => s.next && !s.lost && s.drop >= 15 && s.times >= limit).flatMap(s => {
    const net = s.start.percent - s.next!.after.percent;
    return net >= -2 && Math.abs(net - driven(s.km, usual ?? roughAt(s.start))) <= Math.max(5, s.drop * 0.25) ? [[s.next!.before.id, learned] as const] : [];
  }));
  return { noRefill, fast: stretches.filter(s => s.drop >= (learned ? 15 : 20) && s.times >= limit && !(s.next && (noRefill.has(s.next.before.id) || whileDriving(s.next)))) };
}

/** `scaleAt` gives the fuel in 1% of the gauge at a time. `kmPerUnit` is the mileage to go by until the truck's own is known, or null. */
type Facts = { rows: Gauged[]; fuel: 'CNG' | 'Diesel'; limits: Limits; scaleAt: (at: number) => number | null; kmPerUnit: number | null };

function judge({ rows: all, fuel, limits, scaleAt, kmPerUnit }: Facts) {
  const rows = all.filter((r): r is Row => r.odometer_km !== null), scale = (r: Gauged) => scaleAt(r.at) ?? 0;
  if (!rows.length || !scale(rows[0]!)) return null;
  const pace: Pace = { least: limits.lossPercent, roughAt: r => (kmPerUnit ?? 0) * scale(r) / 1000, idleAt: r => IDLING / scale(r) };
  const rises = findRises(rows, LEAST_RISE), refills = rises.filter(e => e.percent >= limits.refillRise);
  const cylinders = fuel === 'CNG' ? closedCylinders(rows, rises, findLosses(rows, rises, pace), pace, 1 + limits.fastPercent / 100) : { noRefill: new Map<number, boolean>(), fast: [] };
  return { rows, scale, pace, rises, refills, ...cylinders };
}

/** The time of the last reading before each rise that was surely a closed cylinder being opened, and no refill. */
export const cylindersOpened = (facts: Facts) => {
  const judged = judge(facts);
  return new Set(judged?.rises.filter(e => e.percent >= facts.limits.refillRise && judged.noRefill.get(e.before.id)).map(e => e.before.at));
};

/** Everything the gauge of one truck shows that may be a loss, oldest first. */
export function gaugeAlerts(facts: Facts): GaugeAlert[] {
  const judged = judge(facts), { limits } = facts;
  if (!judged) return [];
  const { rows, scale, pace, rises, refills, noRefill, fast } = judged;
  const span = (from: Gauged, to: Gauged, percent: number): Span => ({ from: from.at, to: to.at, percent, milli: Math.round(percent * scale(to)), km: kmOf(from as Row, to as Row) });
  const plain = { times: 0, moving: false, sure: true };
  return [
    ...findLosses(rows, refills, pace, ownMileage(rows)).map(l => ({ kind: 'loss' as const, ...plain, ...span(l.before, l.after, kmOf(l.before, l.after) < 1 ? l.drop : l.extra) })),
    ...fast.map(s => ({ kind: 'fast' as const, ...plain, times: s.times, ...span(s.start, s.end, s.drop) })),
    // A small rise is told only when the truck's usual use is known well enough.
    ...rises.filter(e => whileDriving(e) || (noRefill.has(e.before.id) && (e.percent >= limits.refillRise || noRefill.get(e.before.id))))
      .map(e => ({ kind: 'rise' as const, ...plain, moving: whileDriving(e), sure: whileDriving(e) || noRefill.get(e.before.id)!, ...span(e.before, e.after, e.percent) }))
  ].sort((a, b) => a.from - b.from);
}

/** Gaps in which the truck moved on. Whether the app was asking Tata all that time is for the caller to say: `until` is when the next reading came. */
export function silences(sent: (Reading & Partial<Timed>)[], { silentKm, silentMinutes }: Limits) {
  const rows = sent.filter(r => r.odometer_km !== null);
  return rows.slice(1).flatMap((b, i) => {
    const a = rows[i]!, from = a.ignition === false && !a.speed ? Math.max(a.at, Math.min(a.seen, b.at)) : a.at, km = b.odometer_km! - a.odometer_km!;
    return b.at - from >= silentMinutes * MIN && km > silentKm ? [{ began: a.at, from, to: b.at, until: b.received, km }] : [];
  });
}

/** The fuel used beyond the usual mileage, or null when the mileage is not far enough below it. */
export function extraFuel({ km, milli, usual }: { km: number; milli: number; usual: number }, { mileagePercent }: Pick<Limits, 'mileagePercent'>) {
  return milli > 0 && km / milli * 1000 < usual * (1 - mileagePercent / 100) ? milli - km / usual * 1000 : null;
}

/** Tata is asked every 2 to 5 minutes, so the app was running all through a gap if this many answers came in it. */
export const answersNeeded = ({ from, until }: { from: number; until: number }) => Math.min(5, Math.max(1, Math.floor((until - from) / (6 * MIN)) - 1));
