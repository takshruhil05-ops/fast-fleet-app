import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leftToPay, tripOn } from '../lib/expense-rules.js';

test('what is left on a bill is the full bill less every part paid', () => {
  assert.equal(leftToPay(18500_00, [{ amount: 8500_00 }]), 10000_00);
  assert.equal(leftToPay(18500_00, [{ amount: 8500_00 }, { amount: 10000_00 }]), 0);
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
