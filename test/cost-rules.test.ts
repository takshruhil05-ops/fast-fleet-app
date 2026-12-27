import { test } from 'node:test';
import assert from 'node:assert/strict';
import { costBetween, equalShare, monthShare, paymentsBetween, perMonth, truckSpending } from '../lib/cost-rules.js';

const rs = (rupees: number) => Math.round(rupees * 100);
const yearly = (rupees: number) => ({ every: 'period', amount: rs(rupees), starts_on: '2026-01-01', ends_on: '2026-12-31' }) as const;
const monthly = (rupees: number) => ({ every: 'month', amount: rs(rupees), starts_on: '2025-06-01', ends_on: null }) as const;
const JANUARY = ['2026-01-01', '2026-01-31'] as const;

test('a year of insurance and permits counts evenly by month, and a loan in full', () => {
  assert.equal(costBetween(yearly(60000), ...JANUARY), rs(5000));
  assert.equal(costBetween(yearly(60000), '2026-02-01', '2026-02-28'), rs(5000)); // a short month carries as much
  assert.equal(costBetween(yearly(12000), ...JANUARY), rs(1000));
  assert.equal(costBetween(monthly(28000), ...JANUARY), rs(28000));
});

test('by 15 January the example has built up 24,082 of 49,770 rupees', () => {
  const costs = [yearly(60000), yearly(12000), monthly(28000), monthly(15000), monthly(770)], sum = (to: string) => costs.reduce((total, c) => total + costBetween(c, '2026-01-01', to), 0);
  assert.equal(Math.round(sum('2026-01-15') / 100), 24082);
  assert.equal(sum('2026-01-31'), rs(49770));
});

test('parts of any length add up to the whole cost, to the paisa', () => {
  const cover = { every: 'period', amount: rs(10000.01), starts_on: '2026-01-10', ends_on: '2027-01-09' } as const;
  assert.equal(costBetween(cover, '2025-01-01', '2028-01-01'), rs(10000.01));
  assert.equal(costBetween(cover, '2026-01-01', '2026-03-17') + costBetween(cover, '2026-03-18', '2026-03-18') + costBetween(cover, '2026-03-19', '2027-12-31'), rs(10000.01));
  assert.equal(costBetween(cover, '2025-12-01', '2026-01-09'), 0);
  assert.equal(costBetween(monthly(100), '2026-01-01', '2026-01-10') + costBetween(monthly(100), '2026-01-11', '2026-01-31'), rs(100));
});

test('a cost for every month counts whole months, from its first to its last', () => {
  const loan = { every: 'month', amount: rs(28000), starts_on: '2026-01-10', ends_on: '2026-02-05' } as const;
  assert.equal(costBetween(loan, '2025-12-01', '2026-01-31'), rs(28000));
  assert.equal(costBetween(loan, '2026-02-01', '2026-12-31'), rs(28000));
});

test('an insurance refund lowers the cost of the months that are left', () => {
  const refund = { every: 'period', amount: rs(-12000), starts_on: '2026-07-01', ends_on: '2026-12-31' } as const;
  assert.equal(costBetween(refund, '2026-06-01', '2026-06-30'), 0);
  assert.equal(costBetween(refund, '2026-07-01', '2026-07-31'), rs(-2000));
});

test('the cost per month is shown while it is typed', () => {
  assert.equal(perMonth(yearly(60000)), rs(5000));
  assert.equal(perMonth(monthly(28000)), rs(28000));
  assert.equal(perMonth({ every: 'period', amount: rs(3000), starts_on: '2026-01-01', ends_on: '2026-01-10' }), rs(3000));
});

test('shared costs are split equally, and the shares add up', () => {
  assert.deepEqual([0, 1, 2, 3, 4].map(i => equalShare(rs(3850), i, 5)), Array(5).fill(rs(770)));
  for (const total of [10001, -10001]) assert.equal([0, 1, 2].reduce((sum, i) => sum + equalShare(total, i, 3), 0), total);
});

test('part of a salary follows the days the driver had the truck', () => {
  const days = Array.from({ length: 10 }, (_, i) => `2026-01-${String(i + 1).padStart(2, '0')}`);
  assert.equal(monthShare(rs(5000), days, '2026-01-01', '2026-01-05'), rs(2500));
  assert.equal(monthShare(rs(5000), days, '2026-01-11', '2026-01-31'), 0);
  assert.equal(monthShare(rs(5000), days, ...JANUARY), rs(5000));
});

test('a cost leaves the bank in full on the day it is paid, not day by day', () => {
  const paid = (cost: Parameters<typeof paymentsBetween>[0], from: string, to: string) => paymentsBetween(cost, from, to).map(p => [p.on, p.amount / 100]);
  // A year of insurance from January, paid in December.
  assert.deepEqual(paid({ ...yearly(60000), paid_on: '2025-12-20' }, ...JANUARY), []);
  assert.deepEqual(paid({ ...yearly(60000), paid_on: '2025-12-20' }, '2025-12-01', '2025-12-31'), [['2025-12-20', 60000]]);
  assert.deepEqual(paid({ ...yearly(60000), paid_on: null }, ...JANUARY), [['2026-01-01', 60000]]);
  // A loan on the 31st goes out on the last day of a shorter month, and stops with the loan.
  const loan = { every: 'month', amount: rs(28000), starts_on: '2026-01-31', ends_on: '2026-04-15', paid_on: null } as const;
  assert.deepEqual(paid(loan, '2026-02-01', '2026-12-31'), [['2026-02-28', 28000], ['2026-03-31', 28000], ['2026-04-30', 28000]]);
  // Rent for a month that is paid early in the next one.
  assert.deepEqual(paid({ ...loan, starts_on: '2026-01-01', ends_on: null, paid_on: '2026-02-05' }, ...JANUARY), []);
  assert.deepEqual(paid({ ...loan, starts_on: '2026-01-01', ends_on: null, paid_on: '2026-02-05' }, '2026-02-01', '2026-03-31'), [['2026-02-05', 28000], ['2026-03-05', 28000]]);
});

test('a truck spends its own expenses and an equal part of the shared ones, never a trip expense', () => {
  const e = (counts_in: 'trip' | 'truck' | 'other', truck_id: number | null, rupees: number) => ({ counts_in, truck_id, amount: rs(rupees) });
  const spending = truckSpending([e('truck', 1, 4000), e('truck', 2, 700), e('trip', 1, 300), e('other', null, 900)], 1, 0, 2);
  assert.deepEqual([spending.own.map(x => x.amount), spending.shared], [[rs(4000)], rs(450)]);
});
