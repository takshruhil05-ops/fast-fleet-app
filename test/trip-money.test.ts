import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dueDate, platformFee, tripMoney, type MoneyFacts } from '../lib/trip-money.js';

const rs = (rupees: number) => Math.round(rupees * 100);
// The agreed example in section 4 of the spec, before any money came in.
const EXAMPLE: MoneyFacts = {
  freight: rs(32000), fee: rs(1120), feeKept: true, extras: 0, deductions: 0, gst: 0, tds: 0,
  received: 0, writtenOff: 0, costs: 0, cancelled: null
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
  const money = tripMoney({ ...EXAMPLE, costs: rs(1168), cancelled: { compensation: rs(1000), fee: 0 } });
  assert.equal(money.due, rs(1000));
  assert.equal(money.result, rs(-168));
});

test('an advance on a cancelled trip shows as money to give back', () => {
  assert.equal(tripMoney({ ...EXAMPLE, received: rs(19200), cancelled: { compensation: rs(1000), fee: 0 } }).due, rs(-18200));
});

test('money is due on the booking date, or three days after the delivery proof is approved', () => {
  assert.equal(dueDate({ terms: '2026-01-20', proofApproved: '2026-01-10' }), '2026-01-20');
  assert.equal(dueDate({ terms: null, proofApproved: '2026-01-30' }), '2026-02-02');
  assert.equal(dueDate({ terms: null, proofApproved: null }), null);
});
