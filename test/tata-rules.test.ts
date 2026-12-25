import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepers, parseReading, watchGauge, type Bill, type Reading } from '../lib/tata-rules.ts';

const near = (a: number | undefined | null, b: number, within = 1) => assert.ok(a != null && Math.abs(a - b) <= within, `${a} is not ${b}`);
const MIN = 60_000, HOUR = 60 * MIN, T0 = Date.UTC(2026, 0, 5);
/** One reading at so many hours: gauge percent, odometer, and whether the engine is on. */
const row = (hour: number, percent: number | null, odometer_km: number | null, driving = false): Reading => {
  const at = T0 + Math.round(hour * 60) * MIN;
  return { id: at, at, received: at, seen: at, percent, odometer_km, capacity: 576, ignition: driving, speed: driving ? 50 : 0 };
};
const bill = (id: number, hour: number, kg: number): Bill => ({ id, at: T0 + hour * HOUR, quantity_milli: kg * 1000 });
const at = (hour: number) => T0 + hour * HOUR;
/** Stopped readings every five minutes for a quarter of an hour. */
const stop = (hour: number, percent: number, km: number) => [0, 1, 2, 3].map(i => row(hour + i / 12, percent, km));
const watch = (rows: Reading[], bills: Bill[] = [], more: object = {}) => watchGauge({ rows, bills, fuel: 'CNG', fullTank: 90_000, counts: () => true, ...more });

test('a reading is in UTC, and the values Tata uses for no data are ignored', () => {
  const sent = { registrationNumber: 'hr00 t-0001', eventDateTime: '2026-01-05T18:00:39.000000974', odometer: 1000, primaryFuelLevel: 103.6, primaryFuelTankCapacity: 576, ignitionOn: false, speed: 0 };
  const now = Date.UTC(2026, 0, 5, 18, 2);
  assert.deepEqual(parseReading(sent, now), { registration: 'HR00T0001', at: Date.UTC(2026, 0, 5, 18, 0, 39), odometer_km: 1000, level: 103.6, capacity: 576, ignition: false, speed: 0 });
  for (const none of [65000, 55555, 1500, 0, null, '103']) assert.equal(parseReading({ ...sent, primaryFuelLevel: none }, now)?.level, null, String(none));
  for (const change of [{ eventDateTime: 'soon' }, { registrationNumber: '' }, { eventDateTime: '2026-01-06T18:00:00' }]) assert.equal(parseReading({ ...sent, ...change }, now), null);
});

test('kilograms are the gauge percent of the full tank, or of the cylinder litres × 0.16 when that is blank', () => {
  near(watch(stop(1, 50, 1000)).level?.quantity_milli, 45_000);
  near(watch(stop(1, 50, 1000), [], { fullTank: null }).level?.quantity_milli, 46_080);
  near(watch(stop(1, 50, 1000), [], { fullTank: null, fuel: 'Diesel' }).level?.quantity_milli, 288_000);
});

test('trip fuel is the level at the start, plus fuel filled, less the level at the end', () => {
  // 80% to 30%, filled 30% to 90% for a bill of 54 kg, then down to 40%: 50% and 50% of 90 kg.
  const rows = [...stop(0, 80, 1000), row(3, 55, 1200, true), ...stop(5, 30, 1400), ...stop(5.5, 90, 1400), row(7, 65, 1600, true), ...stop(10, 40, 1800)];
  const use = watch(rows, [bill(1, 5.5, 54)]).useOf(at(0), at(10));
  near(use?.parts[0], 45_000);
  near(use?.parts[1], 45_000);
  assert.equal(use?.estimated, false);
});

test('one odd reading at the start does not decide the level, and a stopped reading is preferred', () => {
  const rows = [row(0, 80, 1000), row(0.05, 72, 1000), row(0.1, 80, 1000), row(0.2, 78, 1005, true), ...stop(10, 30, 1400)];
  near(watch(rows).useOf(at(0), at(10))?.parts[0], 45_000);
});

test('a level is never taken from the other side of a refill', () => {
  // Unloaded at hour 5, and filled ten minutes later.
  const rows = [...stop(0, 80, 1000), row(4.9, 30, 1400), row(5, 30, 1400), row(5.15, 90, 1400), row(5.2, 90, 1400), row(5.25, 90, 1400)];
  const gauge = watch(rows, [bill(1, 5 + 1 / 6, 54)]);
  near(gauge.useOf(at(0), at(5))?.parts[0], 45_000);
});

test('without a good reading near the start or end there is no Tata figure, unless the truck stood still', () => {
  const start = stop(0, 80, 1000);
  assert.equal(watch([...start, row(9.4, 30, 1400), row(10.6, 28, 1420)]).useOf(at(0), at(10)), null);
  assert.equal(watch([...start, row(9.4, 30, 1400)]).useOf(at(0), at(10)), null); // nothing yet says it stood still
  near(watch([...start, row(9.6, 30, 1400), row(10.6, 28, 1420)]).useOf(at(0), at(10))?.parts[0], 45_000); // 24 minutes away
  near(watch([...start, row(7, 30, 1400), row(13, 30, 1400)]).useOf(at(0), at(10))?.parts[0], 45_000);
  // A parked truck repeats one reading, which holds until it was last seen.
  near(watch([...start, { ...row(7, 30, 1400), seen: at(10) }]).useOf(at(0), at(10))?.parts[0], 45_000);
});

test('a gap in the middle of a trip does not matter', () => {
  near(watch([...stop(0, 80, 1000), ...stop(48, 30, 1400)]).useOf(at(0), at(48))?.parts[0], 45_000);
});

test('a rise of 5% is a refill once a second reading confirms it; a glitch, a small rise or a rise while driving is not', () => {
  const before = stop(0, 30, 1000);
  const found = watch([...before, row(1, 50, 1000), row(1.1, 80, 1000), row(1.2, 80, 1000)]).detected;
  assert.equal(found.length, 1);
  near(found[0]!.quantity_milli, 45_000);
  assert.equal(watch([...before, row(1, 80, 1000)]).detected.length, 0);
  assert.equal(watch([...before, { ...row(1, 80, 1000), seen: at(1.2) }]).detected.length, 1);
  assert.equal(watch([...before, row(1, 80, 1000), row(1.1, 30, 1000), row(1.2, 30, 1000)]).detected.length, 0);
  assert.equal(watch([...before, row(1, 34, 1000), row(1.1, 34, 1000)]).detected.length, 0);
  const driving = watch([row(0, 40, 1000, true), row(0.1, 39, 1005, true), row(0.2, 60, 1010, true), row(0.3, 60, 1015, true)]);
  assert.deepEqual([driving.detected.length, driving.moving.length], [0, 1]);
});

test('a real bill replaces the refill Tata found, and the trip keeps the billed amount', () => {
  const rows = [...stop(0, 80, 1000), ...stop(5, 30, 1400), ...stop(5.5, 90, 1400), ...stop(10, 40, 1800)];
  const found = watch(rows), billed = watch(rows, [bill(1, 5.8, 60)]);
  assert.equal(found.detected.length, 1);
  assert.equal(found.useOf(at(0), at(10))?.estimated, true);
  assert.equal(billed.detected.length, 0);
  // 60 kg for a 60% rise makes 1% one kg: 80 + 60 − 40.
  near(billed.useOf(at(0), at(10))!.parts.reduce((a, b) => a + b), 100_000);
});

/** Refills from 20% to 80%, one a day, 480 km apart, with these amounts billed. */
const days = (kilos: number[]) => ({
  rows: kilos.flatMap((_, i) => [...stop(24 * i, 20, 1000 + 480 * i), ...stop(24 * i + 0.5, 80, 1000 + 480 * i)]), bills: kilos.map((kg, i) => bill(i + 1, 24 * i + 0.5, kg))
});

test('real bills set the scale, by the middle value of the last five', () => {
  const { rows, bills } = days([66, 51, 54, 57, 60, 63]); // for 60%: 1.1, 0.85, 0.9, 0.95, 1.0 and 1.05 kg for 1%
  const gauge = watch(rows, bills);
  near(gauge.scaleAt(at(24 * 5 + 1)), 950); // the first has dropped out
  near(gauge.scaleAt(at(24 * 4 + 1)), 950); // of 1.1, 0.85, 0.9, 0.95 and 1.0
  near(gauge.scaleAt(at(1)), 1100);
  near(gauge.scaleAt(at(-1)), 1100); // before any bill, the first one is better than a guess
  assert.equal(gauge.learned, true);
  assert.equal(watch(rows).learned, false);
});

test('a later bill leaves the figure of an earlier trip alone', () => {
  const { rows, bills } = days([60, 60, 48]), trip = [at(0.75), at(24)] as const;
  assert.deepEqual(watch(rows, bills).useOf(...trip), watch(rows, bills.slice(0, 2)).useOf(...trip));
});

test('a bill far from the gauge does not move the scale, and is flagged', () => {
  const { rows, bills } = days([60, 60, 27, 72]), gauge = watch(rows, bills);
  near(gauge.scaleAt(at(100)), 1000);
  assert.equal(gauge.check(bills[1]!, 'kg'), null);
  assert.match(gauge.check(bills[2]!, 'kg')!, /27 kg.*about 60 kg/);
  assert.match(gauge.check(bills[3]!, 'kg')!, /^Billed for 72 kg, but Tata shows only about 60 kg going in/);
});

test('two slips for one fill count together, and are not flagged when their sum fits', () => {
  const rows = [...stop(0, 80, 1000), ...stop(5, 30, 1400), ...stop(5.5, 90, 1400), ...stop(10, 40, 1800)], bills = [bill(1, 5.5, 36), bill(2, 5.6, 18)];
  const gauge = watch(rows, bills), use = gauge.useOf(at(0), at(10))!;
  near(gauge.scaleAt(at(10)), 900);
  assert.deepEqual(use.parts.map(Math.round), [45_000, 0, 45_000]);
  assert.deepEqual(bills.map(b => gauge.check(b, 'kg')), [null, null]);
});

test('a wrong first bill does not hold the scale once two later ones agree', () => {
  const { rows, bills } = days([36, 54, 54]), gauge = watch(rows, bills);
  near(gauge.scaleAt(at(100)), 900);
  // A scale that several bills agree on is not moved by two that are far off: they may both be short fills.
  const known = days([54, 54, 54, 75, 75]);
  near(watch(known.rows, known.bills).scaleAt(at(200)), 900);
});

test('a rise while driving leaves the trip estimated, and a rise across a gap in the readings is a refill', () => {
  const learn = days([54]), later = (rows: Reading[]) => watch([...learn.rows, ...rows], learn.bills).useOf(at(24), at(34))!;
  assert.equal(later([...stop(24, 80, 2000), row(28, 40, 2300, true), row(28.1, 60, 2305, true), row(28.2, 60, 2310, true), ...stop(34, 30, 2600)]).estimated, true);
  const gap = [...stop(24, 80, 2000), row(27.9, 34, 2294, true), row(28, 33, 2300, true), row(28.97, 80, 2362, true), row(29, 80, 2363, true), ...stop(34, 40, 2700)];
  assert.equal(watch([...learn.rows, ...gap], learn.bills).detected.length, 1);
  assert.equal(later(gap).estimated, true);
});

test('a bill where the gauge did not rise is flagged, once Tata has had time to show it', () => {
  const rows = [...stop(0, 30, 1000), ...stop(0.5, 30, 1000)];
  assert.equal(watch(rows, [bill(1, 0.25, 50)]).check(bill(1, 0.25, 50), 'kg'), null);
  assert.match(watch([...rows, ...stop(1.5, 30, 1000)], [bill(1, 0.25, 50)]).check(bill(1, 0.25, 50), 'kg')!, /did not rise/);
});

test('live mileage appears after 100 km, and covers the last 500', () => {
  const drive = (km: number) => Array.from({ length: km / 10 + 1 }, (_, i) => row(i / 5, 90 - i * 10 / 9, 1000 + i * 10, true)); // 1 kg for 10 km
  assert.equal(watch(drive(90)).live(), null);
  const live = watch(drive(100)).live()!;
  near(live.mileage, 10, 0.01);
  assert.equal(live.estimated, true);
  // 400 km at 10 km per kg, a refill, and 510 km at 8 km per kg: only the last 500 count. A bill of 0.9 kg for 1% keeps the scale.
  const fast = Array.from({ length: 41 }, (_, i) => row(i / 5, 90 - i * 10 / 9, 1000 + i * 10, true)), full = [...stop(8.5, 99, 1400)];
  const slow = Array.from({ length: 52 }, (_, i) => row(9 + i / 5, 99 - i * 10 / 7.2, 1400 + i * 10, true)), rise = 99 - fast.at(-1)!.percent!;
  const later = watch([...fast, ...full, ...slow], [bill(1, 8.5, rise * 0.9)]).live()!;
  assert.equal(later.km, 500);
  near(later.mileage, 8, 0.01);
  assert.equal(later.estimated, false);
  // What happened in a long gap is not known, so it is left out.
  const gap = [...drive(100), ...drive(100).map(r => ({ ...r, id: r.id + 1, at: r.at + 48 * HOUR, received: r.received + 48 * HOUR, seen: r.seen + 48 * HOUR, odometer_km: r.odometer_km! + 900 }))];
  assert.equal(watch(gap).live()!.km, 200);
});

test('thinning old readings keeps one an hour and changes no figure', () => {
  const rows = [...stop(0, 80, 1000), ...Array.from({ length: 280 }, (_, i) => row(0.5 + i / 60, 80 - i / 7, 1000 + i, true)), ...stop(5.5, 30, 1400), ...stop(6, 90, 1400), ...stop(10, 40, 1800)];
  const bills = [bill(1, 6, 54)], kept = keepers(rows, [at(0), at(6), at(10)], []), few = rows.filter(r => kept.has(r.id));
  assert.ok(few.length < rows.length / 2, `${few.length} of ${rows.length}`);
  for (let hour = 0; hour < 6; hour++) assert.ok(few.some(r => r.at >= at(hour) && r.at < at(hour + 1)), `hour ${hour}`);
  assert.deepEqual(watch(few, bills).useOf(at(0), at(10)), watch(rows, bills).useOf(at(0), at(10)));
  assert.equal(watch(few).detected.length, 1);
});

test('thinning keeps the driving a mileage was learned from, and never makes a slow rise into a refill', () => {
  const drive = Array.from({ length: 121 }, (_, i) => row(i / 12, 95 - i * 0.6, 1000 + i * 5, true)), few = keepers(drive, [], [at(8)]);
  assert.deepEqual(watch(drive.filter(r => few.has(r.id))).live(at(8)), watch(drive).live(at(8)));
  const creep = Array.from({ length: 21 }, (_, i) => row(i / 4, 40 + i * 0.4, 1000)), kept = keepers(creep, [], []);
  assert.equal(watch(creep).detected.length, 0);
  assert.equal(watch(creep.filter(r => kept.has(r.id))).detected.length, 0);
});
