import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupExpenses, leftToPay, tripOn } from '../lib/expense-rules.js';

test('what is left on a bill is the full bill less every part paid', () => {
  assert.equal(leftToPay(18500_00, [{ amount: 8500_00 }]), 10000_00);
  assert.equal(leftToPay(18500_00, [{ amount: 8500_00 }, { amount: 10000_00 }]), 0);
});

test('expenses fall in three groups, trip ones by trip and truck ones by truck, each with its total', () => {
  const e = (id: number, counts_in: 'trip' | 'truck' | 'other', trip_id: number | null, truck_id: number | null, rupees: number) => ({ id, counts_in, trip_id, truck_id, amount: rupees * 100 });
  const { trip, truck, other } = groupExpenses([e(1, 'trip', 7, 1, 1710), e(2, 'truck', 7, 1, 18500), e(3, 'trip', 8, 2, 400), e(4, 'trip', 7, 1, 100), e(5, 'other', null, null, 900)]);
  const ids = (parts: { id: number | null; items: { id: number }[]; total: number }[]) => parts.map(p => [p.id, p.items.map(i => i.id), p.total]);
  assert.deepEqual([trip.total, ids(trip.parts)], [2210_00, [[7, [1, 4], 1810_00], [8, [3], 400_00]]]);
  assert.deepEqual([truck.total, ids(truck.parts)], [18500_00, [[1, [2], 18500_00]]]);
  assert.deepEqual([other.total, other.items.length], [900_00, 1]);
});

test('the trip for a day follows Indian dates, and a shared day goes to the later trip', () => {
  const trips = [
    { id: 1, truck_id: 1, started_at: '2026-01-05T02:30:00.000Z', ended_at: '2026-01-07T13:00:00.000Z' },
    { id: 2, truck_id: 1, started_at: '2026-01-07T13:00:00.000Z', ended_at: '2026-01-09T19:00:00.000Z' }, // 10 January in India
    { id: 3, truck_id: 2, started_at: '2026-01-01T02:30:00.000Z', ended_at: null }
  ];
  const on = (truck: number, day: string) => tripOn(trips, truck, day)?.id;
  assert.deepEqual([on(1, '2026-01-04'), on(1, '2026-01-06'), on(1, '2026-01-07'), on(1, '2026-01-10'), on(1, '2026-01-11'), on(2, '2026-03-01')], [undefined, 1, 2, 2, undefined, 3]);
});
