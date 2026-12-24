import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diaryTotals, leftToPay, tripOn } from '../lib/expense-rules.js';

test('what is left on a bill is the full bill less every part paid', () => {
  assert.equal(leftToPay(18500_00, [{ amount: 8500_00 }]), 10000_00);
  assert.equal(leftToPay(18500_00, [{ amount: 8500_00 }, { amount: 10000_00 }]), 0);
});

test('a page that lists 1,710 rupees but says 1,716 differs by 6 rupees', () => {
  const lines = [100, 200, 200, 100, 1010, 100].map(r => ({ goesTo: 'trip' as const, amount: r * 100 }));
  assert.deepEqual(diaryTotals(lines, 1716_00), { trip: 1710_00, truck: 0, fuel: 0, received: 0, total: 1710_00, difference: 6_00 });
});

test('fuel, freight and the owner\'s money are kept out of the expense total', () => {
  const totals = diaryTotals([
    { goesTo: 'trip', amount: 500_00 }, { goesTo: 'truck', amount: 550_00 }, { goesTo: 'fuel', amount: 5568_00 },
    { goesTo: 'freight', amount: 6000_00 }, { goesTo: 'owner', amount: 1000_00 }
  ], null);
  assert.deepEqual(totals, { trip: 500_00, truck: 550_00, fuel: 5568_00, received: 7000_00, total: 1050_00, difference: 0 });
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
