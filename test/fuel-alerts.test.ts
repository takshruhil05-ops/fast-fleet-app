import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gaugeAlerts, silences, type GaugeAlert } from '../lib/fuel-alerts.ts';
import { USUAL } from '../lib/limit-rules.js';
import { watchGauge, type Reading } from '../lib/tata-rules.ts';

const near = (a: number | undefined, b: number, within = 0.5) => assert.ok(a !== undefined && Math.abs(a - b) <= within, `${a} is not ${b}`);
const MIN = 60_000, T0 = Date.UTC(2026, 0, 5);
/** One reading at so many minutes. */
const row = (minutes: number, odometer_km: number, percent: number, more: Partial<Reading> = {}): Reading => {
  const at = T0 + minutes * MIN;
  return { id: at, at, received: at, seen: at, percent, odometer_km, capacity: 576, ignition: true, speed: 0, ...more };
};
/** 0.9 kg for 1% of the gauge, and 8 km for one kg, so 7.2 km for 1%. */
function alerts(rows: Reading[], { fuel = 'CNG', ...limits }: { fuel?: 'CNG' | 'Diesel' } & Partial<typeof USUAL> = {}) {
  const all = { ...USUAL, ...limits }, gauge = watchGauge({ rows, bills: [], fuel, fullTank: 90_000, counts: () => true, limits: all });
  return gaugeAlerts({ rows: gauge.rows, fuel, limits: all, scaleAt: gauge.scaleAt, kmPerUnit: 8 });
}
const kinds = (list: GaugeAlert[]) => list.map(a => a.kind);

test('fuel gone from a parked truck is a loss; driving, idling and gas cooling after a refill are not', () => {
  const [loss, ...more] = alerts([row(0, 100, 80), row(10, 100, 80), row(20, 100, 70), row(30, 100, 65), row(40, 100, 65)]);
  assert.equal(more.length, 0);
  assert.deepEqual([loss!.kind, loss!.km, loss!.from, loss!.to], ['loss', 0, T0 + 10 * MIN, T0 + 30 * MIN]);
  near(loss!.milli, 13_500);
  assert.deepEqual(alerts(Array.from({ length: 60 }, (_, i) => row(i * 5, 100 + i * 5, 95 - i * 5 / 7.2, { speed: 60 }))), []);
  assert.deepEqual(alerts(Array.from({ length: 40 }, (_, i) => row(i * 10, 100, 80 - i * 0.25))), []);
  assert.deepEqual(alerts([row(0, 100, 20), row(5, 100, 96), row(20, 100, 92), row(50, 100, 87), row(60, 100, 87)]), []);
});

test('the share that must be missing before fuel counts as lost can be changed', () => {
  const rows = [row(0, 100, 80), row(10, 100, 80), row(20, 100, 74), row(30, 100, 74)];
  assert.deepEqual(kinds(alerts(rows)), []);
  assert.deepEqual(kinds(alerts(rows, { lossPercent: 5 })), ['loss']);
});

test('more fuel used than the distance needs counts only the extra part', () => {
  const [loss] = alerts([row(0, 1721, 60), row(12, 1741, 40), row(15, 1741, 40)]);
  assert.deepEqual([loss!.kind, loss!.km], ['loss', 20]);
  near(loss!.milli, 15_200, 700); // 18 kg gone, about 2.5 kg of it driven, and a little for the engine
});

test('the truck\'s own mileage replaces the rough one once 300 km were watched', () => {
  const drive = Array.from({ length: 61 }, (_, i) => row(i * 10, 1000 + i * 9, 100 - i * 9 / 6)); // really 6 km for 1%
  const at = drive.at(-1)!, far = (from: number) => [row(from, 1000 + 540 + 300, 0 + at.percent! + 40), row(from + 5, 1840, at.percent! + 40)];
  const full = row(620, 1540, at.percent! + 90), rest = [...drive, full, ...far(1500)]; // 300 km on 50% is still 6 km for 1%
  assert.deepEqual(kinds(alerts(rest)), []);
});

/** Drives at 40 km an hour. `open` is the share of the cylinders in use: with half of them shut the gauge falls twice as fast. */
function truck() {
  const rows = [row(0, 1000, 100)];
  let minutes = 0, km = 1000, percent = 100;
  const log = (speed = 40) => { rows.push(row(minutes, Math.round(km), percent, { speed })); };
  return {
    rows,
    drive(far: number, open = 1) { for (const end = km + far; km < end - 0.01;) { const d = Math.min(4, end - km); km += d; minutes += d * 1.5; percent -= d / 7.2 / open; log(); } return this; },
    stop(to: number) { minutes += 6; log(0); minutes += 24; percent = to; log(0); minutes += 6; log(0); return this; },
    jump(to: number) { minutes += 3; km += 2; percent = to; log(); minutes += 3; km += 2; log(); return this; },
    percent: () => percent
  };
}

test('honest refills, part refills and a heavier run raise nothing about cylinders', () => {
  const honest = truck();
  for (let i = 0; i < 4; i++) honest.drive(430).stop(100);
  assert.deepEqual(alerts(honest.drive(200, 1 / 1.3).stop(85).rows), []);
});

test('fuel that rises while driving points to a closed cylinder, also when the rise is small', () => {
  const rise = alerts(truck().drive(200, 0.5).jump(72).rows).find(a => a.kind === 'rise')!;
  assert.equal(rise.moving, true);
  near(rise.milli, 24_800, 300);
  const small = truck().drive(100);
  assert.deepEqual(kinds(alerts(small.jump(small.percent() + 4).rows)), ['rise']);
});

test('a rise at a stop, when the distance fits no fuel being added, points to a closed cylinder', () => {
  const stopped = truck();
  for (let i = 0; i < 3; i++) stopped.drive(430).stop(100);
  stopped.drive(40);
  const top = stopped.percent(), found = alerts(stopped.drive(200, 0.5).stop(top - 200 / 7.2).rows);
  assert.deepEqual(found.map(a => [a.kind, a.moving]), [['rise', false]]);
});

test('a gauge that falls much faster than usual points to a closed cylinder, for CNG only', () => {
  const shut = truck();
  for (let i = 0; i < 3; i++) shut.drive(430).stop(100);
  shut.drive(250, 0.5);
  const [fast, ...more] = alerts(shut.rows);
  assert.deepEqual([fast!.kind, more.length], ['fast', 0]);
  near(fast!.times, 2, 0.1);
  assert.deepEqual(kinds(alerts(shut.rows, { fuel: 'Diesel' })), []);
  assert.deepEqual(kinds(alerts(shut.rows, { fastPercent: 150 })), []);
});

test('Tata went silent when the truck moved more than 15 km in a gap of 30 minutes or more', () => {
  const gap = (minutes: number, km: number, more = {}) => silences([row(0, 1000, 80, more), row(minutes, 1000 + km, 75)], USUAL).map(s => [s.from, s.km]);
  assert.deepEqual(gap(30, 16), [[T0, 16]]);
  assert.deepEqual([gap(29, 16), gap(30, 15)], [[], []]);
  // A parked truck repeats its last reading, so the silence begins when that was last seen.
  assert.deepEqual(gap(300, 16, { ignition: false, seen: T0 + 280 * MIN }), []);
});
