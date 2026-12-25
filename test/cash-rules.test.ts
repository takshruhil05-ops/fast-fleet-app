import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cashReport, type CashFacts } from '../lib/cash-rules.ts';

const rs = (rupees: number) => rupees * 100, JANUARY = { from: '2026-01-01', to: '2026-01-31' };
const bank = (received_on: string, amount: number) => ({ received_on, amount: rs(amount), received_by: 'bank' as const });
const trip = (id: number, ended_at: string | null, facts: { freight: number; fee?: number; fuel?: number; tolls?: number; due: number }, ...receipts: CashFacts['trips'][number]['receipts']) => ({
  id, truck_id: 1, ended_at, stage: ended_at ? 'closed' : 'running', earned: rs(facts.freight), fee: rs(facts.fee ?? 0), fee_kept: true, gst: 0, tds: 0, written_off: 0,
  fuel_cost: rs(facts.fuel ?? 0), tolls: rs(facts.tolls ?? 0), due: rs(facts.due), receipts
});
const cost = (name: string, kind: string, every: 'month' | 'period', amount: number, paid_on: string | null = null) => ({ name, kind, every, truck_id: 1, amount: rs(amount), starts_on: '2026-01-01', ends_on: every === 'period' ? '2026-12-31' : null, paid_on });
const NOTHING: CashFacts = { profit: 0, truckCount: 1, trips: [], idleFuel: 0, idleTolls: 0, expenses: [], costs: [], salary: 0, refills: [], topUps: [], tolls: [], driverLines: [] };

/** The January of section 8 of the spec. Trip 1 is the example of section 4; the other trips are shortened to the money that matters here. */
const EXAMPLE: CashFacts = {
  ...NOTHING, profit: rs(13730),
  trips: [
    trip(1, '2026-01-03T12:30:00.000Z', { freight: 32000, fee: 1120, fuel: 7420, tolls: 2600, due: 0 }, bank('2025-12-29', 19200), bank('2026-01-06', 11680)),
    trip(2, '2026-01-09T12:30:00.000Z', { freight: 20000, fuel: 5000, due: 0 }, bank('2026-01-10', 20000)),
    trip(3, '2026-01-15T12:30:00.000Z', { freight: 26000, fuel: 5000, due: 0 }, bank('2026-01-16', 26000)),
    trip(4, '2026-01-25T12:30:00.000Z', { freight: 32000, fee: 1120, fuel: 7440, due: 0 }, bank('2026-01-18', 19200), bank('2026-02-03', 11680)),
    trip(5, '2026-02-02T12:30:00.000Z', { freight: 32000, fee: 1120, fuel: 7440, due: 0 }, bank('2026-01-29', 19200), bank('2026-02-05', 11680))
  ],
  idleFuel: rs(372), idleTolls: rs(128),
  expenses: [
    // What the four trips cost beside fuel, tolls and fees, 1,500 of it bhatta, all paid in the month.
    { id: 1, what: 'Trip costs', counts_in: 'trip', trip_id: 2, truck_id: 1, amount: rs(32000 + 20000 + 26000 + 32000 - 2240 - 24860 - 2600 - 1500 - 68000), spent_on: '2026-01-09', payments: [{ amount: rs(10800), paid_by: 'business', paid_on: '2026-01-09' }] },
    { id: 2, what: 'Clutch repair', counts_in: 'truck', trip_id: null, truck_id: 1, amount: rs(4000), spent_on: '2026-01-20', payments: [{ amount: rs(4000), paid_by: 'driver', paid_on: '2026-01-20' }] }
  ],
  costs: [cost('Insurance', 'insurance', 'period', 60000, '2025-12-20'), cost('Permit', 'permit', 'period', 12000, '2025-12-20'), cost('Loan', 'loan', 'month', 28000), { ...cost('Hosting', 'other', 'month', 770), truck_id: null }],
  salary: rs(15000),
  refills: [{ filled_at: '2026-01-17T04:30:00.000Z', truck_id: 1, paid_amount: rs(24860 + 372 + 8000), paid_by: 'business' }],
  topUps: [{ at: '2026-01-02T04:30:00.000Z', amount: rs(2728) }],
  tolls: [{ at: '2026-01-02T04:30:00.000Z', cost: rs(2600), truck_id: 1, outside: false }, { at: '2026-01-16T04:30:00.000Z', cost: rs(128), truck_id: 1, outside: false }],
  driverLines: [
    { kind: 'bhatta', on: '2026-01-03', amount: rs(1500), change: rs(1500), driver_id: 1 }, { kind: 'expense', on: '2026-01-20', amount: rs(4000), change: rs(4000), driver_id: 1 },
    { kind: 'salary', on: '2026-01-31', amount: rs(15000), change: rs(15000), driver_id: 1 }, { kind: 'sent', on: '2026-01-31', amount: rs(16500), change: -rs(16500), driver_id: 1 }
  ]
};

test('the January example turns 13,730 rupees of profit into 4,050 of cash, line by line', () => {
  const { steps, total, moneyIn, moneyOut } = cashReport(EXAMPLE, JANUARY);
  assert.deepEqual(steps.map(s => [s.name, s.amount / 100]), [
    [`Freight still due on ${'31 Jan'} 2026`, -11680],
    ['Freight received before 1 Jan 2026', -19200],
    ['Freight received for other trips', 19200],
    ['Fuel bought, not used yet', -8000],
    ['Drivers are owed more', 4000],
    ['Insurance and monthly costs, paid on other dates', 6000]
  ]);
  assert.equal(total, rs(4050));
  assert.equal(moneyIn - moneyOut, rs(4050));
});

test('salary that has built up but waits for the end of the month is named as such', () => {
  const half = cashReport({ ...NOTHING, profit: -rs(7500), salary: rs(7500) }, { from: '2026-01-01', to: '2026-01-15' });
  assert.deepEqual([half.steps, half.total], [[{ name: 'Driver salary not added yet', amount: rs(7500) }], 0]);
});
