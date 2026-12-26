import { test } from 'node:test';
import assert from 'node:assert/strict';
import { USUAL } from '../lib/limit-rules.js';
import { balanceOf, ledger, refillChecks, startSeen, type LedgerRefill, type LedgerTrip, type Start } from '../lib/fuel-rules.ts';

const near = (a: number, b: number, within = 0.5) => assert.ok(Math.abs(a - b) <= within, `${a} is not ${b}`);
const at = (hour: number) => new Date(Date.UTC(2026, 0, 1, hour)).toISOString();
// 100 kg at ₹90 in a full tank, at 1,000 km, with a rough 8 km per kg.
const START: Start = { at: at(0), odometer_km: 1000, quantity_milli: 100_000, full: true, price: 90_00, rough_m_per_unit: 8000 };
const trip = (id: number, from: number, to: number | null, odometer_km: number | null): LedgerTrip => ({ id, started_at: at(from), ended_at: to === null ? null : at(to), odometer_km });
const refill = (id: number, hour: number, kg: number, rupees: number, odometer_km: number | null, full = false): LedgerRefill => ({ id, at: at(hour), quantity_milli: kg * 1000, amount: rupees * 100, odometer_km, full });
const TRIPS = [trip(1, 0, 10, 1240), trip(2, 10, 20, 1400)];

test('45 kg left at ₹90 plus 55 kg for ₹5,225 is ₹92.75 per kg', () => {
  const l = ledger({ ...START, quantity_milli: 45_000, full: false }, [refill(1, 5, 55, 5225, 1000)], []);
  near(l.tank.quantity, 100_000);
  near(l.tank.value, 9275_00);
  near(l.tank.price, 92_75);
});

test('a full refill shares the gap by distance across the trips since the last full one', () => {
  const before = ledger(START, [], TRIPS);
  near(before.trips.get(1)!.quantity, 30_000);
  near(before.trips.get(2)!.quantity, 20_000);
  assert.equal(before.trips.get(1)!.state, 'estimated');

  const after = ledger(START, [refill(1, 21, 55, 5225, 1400, true)], TRIPS);
  near(after.trips.get(1)!.quantity, 33_000);
  near(after.trips.get(2)!.quantity, 22_000);
  near(after.trips.get(1)!.cost, 2970_00);
  near(after.trips.get(2)!.cost, 1980_00);
  assert.equal(after.trips.get(1)!.state, 'real');
  near(after.tank.price, 92_75);
});

test('a partial refill counts in the stretch, and a full one without an odometer does not end it', () => {
  const l = ledger(START, [refill(1, 5, 20, 1800, 1100), refill(2, 15, 15, 1350, null, true), refill(3, 21, 15, 1350, 1400, true)], TRIPS);
  assert.deepEqual([...l.mileages], [[3, 8]]); // 400 km on 50 kg
  near(l.trips.get(1)!.quantity, 30_000);
});

test('the average covers the last five stretches, by total distance and total fuel', () => {
  // The first stretch, 100 km on 50 kg, drops out. The rest: 500 km on 40 + 4 × 15 = 100 kg.
  const kilos = [50, 40, 15, 15, 15, 15], refills = kilos.map((kg, i) => refill(i + 1, i + 1, kg, kg * 90, 1100 + i * 100, true));
  const l = ledger(START, refills, []);
  near(l.average, 5, 1e-9);
  assert.equal(l.learned, 5);
});

test('starting with a tank that was not full, the rough mileage gives way to the first real one, and stays there', () => {
  const start = { ...START, quantity_milli: 60_000, full: false };
  const first = refill(1, 11, 70, 6300, 1240, true), second = refill(2, 21, 16, 1440, 1400, true);
  near(ledger(start, [first], TRIPS).trips.get(1)!.quantity, 30_000);
  const l = ledger(start, [first, second], TRIPS); // 160 km on 16 kg, so 10 km per kg
  near(l.trips.get(1)!.quantity, 24_000);
  near(ledger(start, [first, second, refill(3, 30, 20, 1800, 1500, true)], TRIPS).trips.get(1)!.quantity, 24_000);
  assert.equal(l.trips.get(1)!.state, 'estimated');
  near(l.trips.get(2)!.quantity, 16_000);
  assert.equal(l.trips.get(2)!.state, 'real');
});

test('without the odometer between two trips, neither gets a figure', () => {
  const l = ledger(START, [], [trip(1, 0, 10, null), trip(2, 10, 20, 1400), trip(3, 20, 30, 1480)]);
  assert.deepEqual([1, 2, 3].map(id => l.trips.get(id)!.state), ['odometer', 'odometer', 'estimated']);
  // An odometer typed on a refill at the same moment is enough.
  const known = ledger(START, [refill(1, 10, 20, 1800, 1240)], [trip(1, 0, 10, null), trip(2, 10, 20, 1400)]);
  assert.deepEqual([1, 2].map(id => known.trips.get(id)!.state), ['estimated', 'estimated']);
  near(known.trips.get(1)!.quantity, 30_000);
});

test('a refill in the same minute as unloading shares its odometer, so the trip pays the price before the refill', () => {
  const l = ledger(START, [refill(1, 10, 80, 8800, null, true)], [trip(1, 0, 10, 1640)]);
  near(l.trips.get(1)!.cost, 7200_00);
  assert.equal(l.trips.get(1)!.state, 'real');
});

test('a refill without an odometer leaves the cost of that trip an estimate, even after a full refill', () => {
  const refills = [refill(1, 5, 20, 3000, null), refill(2, 21, 30, 2700, 1400, true)];
  const l = ledger(START, refills, TRIPS);
  assert.deepEqual([1, 2].map(id => l.trips.get(id)!.state), ['estimated', 'real']);
});

test('the lines of the balance add up exactly in whole grams and paise', () => {
  const trips = [trip(1, 0, 10, 1111), trip(2, 10, 20, 1222), trip(3, 20, 30, 1333)];
  const b = balanceOf(START, ledger({ ...START, rough_m_per_unit: 7000 }, [refill(1, 15, 33, 3100, 1200)], trips));
  for (const key of ['quantity', 'value'] as const) assert.equal(b.start[key] + b.bought[key], b.trips[key] + b.outside[key] + b.left[key]);
  near(b.left.quantity, 133_000 - 333 / 7 * 1000, 2);
});

test('using exactly what was in the tank is not reported as using too much', () => {
  for (let km = 1; km <= 800; km++) assert.equal(ledger(START, [refill(1, 5, 100, 9000, 1000 + km, true)], []).shortSince, null, `${km} km`);
  assert.equal(ledger(START, [], [trip(1, 0, 10, 1900)]).shortSince, trip(1, 0, 10, 1900).ended_at);
});

test('an odometer that goes backwards never gives negative fuel', () => {
  const l = ledger(START, [], [trip(1, 0, 10, 900), trip(2, 10, 20, 1160)]);
  assert.equal(l.trips.get(1)!.state, 'odometer');
  near(l.tank.quantity, 80_000);
});

test('a trip from before the starting point, and refills up to it, are not counted', () => {
  const l = ledger({ ...START, at: at(5) }, [refill(1, 5, 50, 4500, 1000, true)], TRIPS);
  assert.equal(l.trips.get(1)!.state, 'before');
  assert.equal(l.bought.quantity, 0);
});

test('fuel used outside trips is kept apart from them', () => {
  const l = ledger(START, [refill(1, 15, 10, 900, 1320)], [trip(1, 0, 10, 1240), trip(2, 20, 30, 1400)]);
  near(l.outside.quantity, 10_000);
  near(l.trips.get(2)!.quantity, 10_000);
});

test('a trip with a figure from Tata is charged that, each part at the price of the fuel then in the tank', () => {
  // 55 of the 100 kg are used at ₹90. The 45 kg left and 55 kg for ₹5,225 then cost ₹92.75 each.
  const trips = [{ ...trip(1, 0, 10, 1800), tata: { parts: [55_000, 20_000], estimated: false } }, trip(2, 10, 20, 1960)];
  const l = ledger(START, [refill(1, 5, 55, 5225, 1450)], trips), one = l.trips.get(1)!;
  near(one.quantity, 75_000);
  near(one.cost, 4950_00 + 1855_00);
  assert.deepEqual([one.state, one.by, one.km, l.trips.get(2)!.by, l.trips.get(2)!.state], ['real', 'tata', 800, 'mileage', 'estimated']);
  near(l.trips.get(2)!.quantity, 20_000); // the backup: 160 km at 8 km per kg
  near(l.tank.quantity, 60_000);
});

test('a trip with a figure from Tata needs no odometer, and stays estimated while Tata says so', () => {
  const l = ledger(START, [], [{ ...trip(1, 0, 10, null), tata: { parts: [30_000], estimated: true } }, trip(2, 10, 20, 1400)]);
  const one = l.trips.get(1)!;
  assert.deepEqual([one.quantity, one.state, one.distance, l.trips.get(2)!.state], [30_000, 'estimated', false, 'odometer']);
  // With the odometer where each trip began, a trip after it has its own distance.
  const known = ledger(START, [], [{ ...trip(1, 0, 10, null), tata: { parts: [30_000], estimated: true } }, { ...trip(2, 10, 20, 1400), start_odometer_km: 1240 }]);
  near(known.trips.get(2)!.quantity, 20_000);
});

test('a full refill settles no mileage trip while a refill found by Tata still waits for its bill', () => {
  const refills = [{ ...refill(1, 5, 20, 1800, 1100), detected: true }, refill(2, 21, 30, 2700, 1400, true)];
  assert.equal(ledger(START, refills, TRIPS).trips.get(2)!.state, 'estimated');
  assert.equal(ledger(START, [refill(1, 5, 20, 1800, 1100), refills[1]!], TRIPS).trips.get(2)!.state, 'real');
});

test('live mileage stands in for the rough figure until a real stretch exists', () => {
  const l = ledger(START, [], [{ ...trip(1, 0, 10, 1240), mileage: 6 }]);
  near(l.trips.get(1)!.quantity, 40_000);
});

test('fuel balances in quantity and rupees over 20,000 random histories', () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let k = 0; k < 20_000; k++) {
    let hour = 0, odo = 1000, open: LedgerTrip | null = null;
    const refills: LedgerRefill[] = [], trips: LedgerTrip[] = [];
    for (let i = 0; i < 12; i++) {
      hour += Math.floor(random() * 3);
      odo += Math.floor(random() * 300);
      const typed = random() < 0.15 ? null : random() < 0.05 ? odo - 500 : odo;
      if (random() < 0.5) refills.push(refill(i, hour, 5 + Math.floor(random() * 90), 500 + Math.floor(random() * 9000), typed, random() < 0.6));
      else if (open) { open.ended_at = at(hour); open.odometer_km = typed; open = null; }
      else trips.push(open = { ...trip(i, hour, null, null), ...(random() < 0.4 && { tata: { parts: Array.from({ length: 14 }, () => Math.floor(random() * 30_000)), estimated: random() < 0.5 } }) });
    }
    const l = ledger({ ...START, full: random() < 0.5 }, refills, trips), used = [...l.trips.values()], counted = refills.filter(r => r.at > START.at);
    const add = (list: number[]) => list.reduce((a, b) => a + b, 0);
    near(100_000 + add(counted.map(r => r.quantity_milli)), add(used.map(t => t.quantity)) + l.outside.quantity + l.tank.quantity, 0.01);
    near(9000_00 + add(counted.map(r => r.amount)), add(used.map(t => t.cost)) + l.outside.cost + l.tank.value, 0.01);
    near(add(used.map(t => t.km)) + l.outside.km, l.odometer_km - 1000, 1e-6);
    assert.ok(used.every(t => t.quantity >= 0 && t.cost >= 0), `history ${k}`);
  }
});

test('a refill is checked for its price, payment, tank and odometer', () => {
  const usual = { at: at(5), quantity_milli: 50_000, pump_amount: 4750_00, paid_amount: 4750_00, odometer_km: 1200 };
  const known = { unit: 'kg', fullTank: 75_000, lastPrice: 95_00, odometers: [{ at: at(1), km: 1000 }, { at: at(9), km: 1400 }] };
  const keys = (change: object, more: object = {}) => refillChecks({ ...usual, ...change }, { ...known, limits: USUAL, ...more }).map(c => c.key);
  assert.deepEqual(keys({}), []);
  assert.deepEqual(keys({ paid_amount: 4760_00 }), []);
  assert.deepEqual(keys({ paid_amount: 4760_01 }), ['gapOk']);
  assert.deepEqual(keys({ pump_amount: 5462_50, paid_amount: 5462_50 }), []); // exactly 15% more
  assert.deepEqual(keys({ pump_amount: 5463_00, paid_amount: 5463_00 }), ['priceOk']);
  assert.deepEqual(keys({ pump_amount: 4000_00, paid_amount: 4000_00 }), ['priceOk']);
  assert.deepEqual(keys({ pump_amount: 4000_00, paid_amount: 4000_00 }, { lastPrice: null }), []);
  assert.deepEqual(keys({ quantity_milli: 76_000, pump_amount: 7220_00, paid_amount: 7220_00 }), ['tankOk']);
  assert.deepEqual(keys({ odometer_km: 999 }), ['odometerOk']);
  assert.deepEqual(keys({ odometer_km: 1401 }), ['odometerOk']);
  assert.deepEqual(keys({ odometer_km: null }), []);
});

test('the first full refill shows what the starting fuel really was, and the trips before it keep their fuel', () => {
  // 320 km at 8 km per kg is 40 kg. Then 60 kg fills the 90 kg tank, so 70 kg was in it at the start.
  const at = (day: string) => `2026-01-${day}T06:00:00.000Z`, start = { at: at('01'), odometer_km: 1000, quantity_milli: 54_000, full: false, price: 9300, rough_m_per_unit: 8000 };
  const refill = { id: 1, at: at('04'), quantity_milli: 60_000, amount: 558_000, odometer_km: 1320, full: true }, trips = [{ id: 1, started_at: at('01'), ended_at: at('03'), odometer_km: 1320 }];
  const seen = (quantity_milli: number, full = false, r = refill) => { const s = { ...start, quantity_milli, full }, result = ledger(s, [r], trips); return [startSeen(s, result, 90_000), result.trips.get(1)!.quantity]; };
  assert.deepEqual(seen(54_000), [70_000, 40_000]);
  assert.deepEqual(seen(70_000), [null, 40_000]);
  assert.deepEqual(seen(64_000), [null, 40_000]); // within a tenth of the tank, which the rough mileage can explain
  assert.equal(seen(54_000, false, { ...refill, full: false })[0], null);
  assert.equal(seen(90_000, true)[0], null); // it was full, so there is nothing to find out
  assert.equal(seen(54_000, false, { ...refill, quantity_milli: 20_000 })[0], null); // 110 kg does not fit: a refill is missing
});
