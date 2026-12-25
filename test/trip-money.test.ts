import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dueDate, isEstimated, platformFee, stillMissing, tripMoney, type MoneyFacts } from '../lib/trip-money.js';

const rs = (rupees: number) => Math.round(rupees * 100);
// The agreed example in section 4 of the spec, before any money came in.
const EXAMPLE: MoneyFacts = {
  freight: rs(32000), fee: rs(1120), feeKept: true, extras: 0, deductions: 0, gst: 0, tds: 0,
  received: 0, writtenOff: 0, costs: rs(1900), fuel: rs(7420), tolls: rs(2600), bhatta: rs(1500), cancelled: null
};

test('the platform fee is 3.5% for FR8, 99 rupees for Raaho and nothing for a transporter', () => {
  assert.equal(platformFee('FR8', rs(32000)), rs(1120));
  assert.equal(platformFee('Raaho', rs(32000)), rs(99));
  assert.equal(platformFee('Transporter', rs(32000)), 0);
});

test('still due for the agreed example is 11,680 rupees', () => {
  assert.equal(tripMoney({ ...EXAMPLE, received: rs(19200) }).due, rs(11680));
});

test('still due is higher by the fee when the platform does not keep it', () => {
  assert.equal(tripMoney({ ...EXAMPLE, received: rs(19200), feeKept: false }).due, rs(12800));
});

test('extras and GST raise what is due; deductions, TDS and a write-off lower it', () => {
  const money = tripMoney({ ...EXAMPLE, extras: rs(500), deductions: rs(1000), gst: rs(1600), tds: rs(320), received: rs(19200), writtenOff: rs(60) });
  assert.equal(money.earned, rs(31500));
  assert.equal(money.due, rs(12400));
});

test('a cancelled trip earns its compensation, not its freight', () => {
  const money = tripMoney({ ...EXAMPLE, costs: 0, fuel: rs(928), tolls: rs(240), bhatta: null, cancelled: { compensation: rs(1000), fee: 0 } });
  assert.equal(money.due, rs(1000));
  assert.equal(money.profit, rs(-168));
});

test('an advance on a cancelled trip shows as money to give back', () => {
  assert.equal(tripMoney({ ...EXAMPLE, received: rs(19200), cancelled: { compensation: rs(1000), fee: 0 } }).due, rs(-18200));
});

test('money is due on the booking date, or three days after the delivery proof is approved', () => {
  assert.equal(dueDate({ terms: '2026-01-20', proofApproved: '2026-01-10' }), '2026-01-20');
  assert.equal(dueDate({ terms: null, proofApproved: '2026-01-30' }), '2026-02-02');
  assert.equal(dueDate({ terms: null, proofApproved: null }), null);
});

test('the agreed example makes 17,460 rupees, and each change to it gives the stated profit', () => {
  const profit = (change: Partial<MoneyFacts> = {}) => tripMoney({ ...EXAMPLE, received: rs(19200), ...change }).profit;
  assert.equal(profit(), rs(17460));
  assert.equal(profit({ fuel: rs(7884) }), rs(16996)); // 5 kg more, rounded to whole rupees as in the spec
  assert.equal(profit({ deductions: rs(1000) }), rs(16460));
  assert.equal(profit({ writtenOff: rs(100) }), rs(17360));
  assert.equal(profit({ feeKept: false, gst: rs(1600), tds: rs(320) }), rs(17460), 'who holds the fee, GST and TDS never change profit');
});

const DONE = { cancelled: false, endedAt: '2026-01-07T13:00:00.000Z', now: '2026-02-01T00:00:00.000Z', covered: true, diary: true, bhatta: rs(1500), fuelState: 'real', due: 0 } as const;
test('a trip is complete only when every closing condition is met, and what is missing is named', () => {
  assert.deepEqual(stillMissing(DONE), []);
  assert.deepEqual(stillMissing({ ...DONE, diary: false, covered: false }), ['diary', 'tolls']);
  assert.deepEqual(stillMissing({ ...DONE, due: 1 }), ['freight']);
  assert.deepEqual(stillMissing({ ...DONE, due: -1 }), []);
  assert.deepEqual(stillMissing({ ...DONE, bhatta: null }), ['bhatta']);
  assert.deepEqual(stillMissing({ ...DONE, bhatta: 0 }), []);
  for (const fuelState of [null, 'odometer', 'before'] as const) assert.deepEqual(stillMissing({ ...DONE, fuelState }), ['fuel']);
  assert.deepEqual(stillMissing({ ...DONE, fuelState: 'estimated' }), [], 'an estimate may change later, but does not stop closing');
});

test('late tolls are waited for until two full days after the trip ended', () => {
  assert.deepEqual(stillMissing({ ...DONE, now: '2026-01-09T12:59:00.000Z' }), ['wait']);
  assert.deepEqual(stillMissing({ ...DONE, now: '2026-01-09T13:00:00.000Z' }), []);
});

test('a cancelled trip waits only for its fuel and tolls', () => {
  assert.deepEqual(stillMissing({ ...DONE, cancelled: true, diary: false, bhatta: null, due: rs(1000), covered: false, fuelState: null }), ['tolls', 'fuel']);
});

test('only fuel that may still change makes a trip estimated', () => {
  assert.deepEqual((['estimated', 'real', 'odometer', 'before', null] as const).map(isEstimated), [true, false, false, false, false]);
});
