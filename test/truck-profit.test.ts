import { test } from 'node:test';
import assert from 'node:assert/strict';
import { truckProfit } from '../lib/truck-profit.ts';

const rs = (rupees: number) => rupees * 100, JANUARY = { from: '2026-01-01', to: '2026-01-31' };
const trip = (ended_at: string, profit: number) => ({ truck_id: 1, ended_at, profit: rs(profit) });
const yearly = (name: string, amount: number) => ({ truck_id: 1, name, every: 'period' as const, amount: rs(amount), starts_on: '2026-01-01', ends_on: '2026-12-31' });
const monthly = (truck_id: number | null, name: string, amount: number) => ({ truck_id, name, every: 'month' as const, amount: rs(amount), starts_on: '2026-01-01', ends_on: null });
const NOTHING = { trips: [], costs: [], salaries: [], expenses: [], idleFuel: [], idleTolls: [] };

test('the January example in the spec gives 13,730 rupees', () => {
  const result = truckProfit({ id: 1, index: 0, of: 5 }, {
    // The fifth ends on 1 February in India, though it is still January in UTC.
    trips: [trip('2026-01-03T12:30:00.000Z', 17460), trip('2026-01-09T12:30:00.000Z', 14200), trip('2026-01-15T12:30:00.000Z', 19800), trip('2026-01-31T18:00:00.000Z', 16540), trip('2026-01-31T19:00:00.000Z', 20000)],
    costs: [yearly('Insurance', 60000), yearly('Permit', 12000), monthly(1, 'Loan', 28000), monthly(null, 'Hosting', 3850)],
    salaries: [{ truck_id: 1, driver: 'Driver A', amount: rs(15000) }],
    expenses: [{ what: 'Repair', counts_in: 'truck', truck_id: 1, amount: rs(4000), spent_on: '2026-01-20' }],
    idleFuel: [{ truck_id: 1, at: '2026-01-17T04:30:00.000Z', cost: rs(372) }], idleTolls: [{ truck_id: 1, at: '2026-01-16T04:30:00.000Z', cost: rs(128) }]
  }, JANUARY);
  assert.deepEqual([result.trip_profit, result.profit], [rs(68000), rs(13730)]);
});

test('a trip expense never lowers truck profit twice, and other expenses are split', () => {
  const expense = (counts_in: 'trip' | 'other', amount: number) => ({ what: 'Made up', counts_in, truck_id: counts_in === 'trip' ? 1 : null, amount: rs(amount), spent_on: '2026-01-20' });
  assert.equal(truckProfit({ id: 1, index: 0, of: 5 }, { ...NOTHING, expenses: [expense('trip', 700), expense('other', 1000)] }, JANUARY).profit, rs(-200));
});
