import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchToll, readStatement } from '../lib/fastag-rules.ts';
import { refund, statement, toll, topUp } from './statement.ts';

const A = { id: 1, started_at: '2026-01-05T02:30:00.000Z', ended_at: '2026-01-07T13:00:00.000Z' };
const B = { id: 2, started_at: '2026-01-07T13:00:00.000Z', ended_at: '2026-01-09T06:00:00.000Z' };
const C = { id: 3, started_at: '2026-01-12T06:00:00.000Z', ended_at: null };

test('only tolls and adjustments are costs; transfers are left out and top-ups are kept apart', () => {
  const { rows, from, to } = readStatement(statement(
    toll({ at: '06-01-2026 10:00:05', processed: '07-01-2026 21:00:00', id: '1_100001', amount: 80.5, plaza: 'Plaza, North' }),
    toll({ at: '06-01-2026 11:00:00', id: '2_100001', amount: 130 }, 'Toll Debit adjustment'), topUp('9-9', '05-01-2026 09:00:00', 3000)));
  assert.deepEqual(rows.map(r => [r.kind, r.bankId, r.amount]), [['toll', '1_100001', 8050], ['adjustment', '2_100001', 13000], ['top_up', '9-9', 300000]]);
  // Travel time decides the trip, whenever the bank processed it. Indian time is saved in UTC.
  assert.deepEqual([rows[0]!.at, rows[0]!.vehicle, rows[0]!.tag, rows[0]!.plaza], ['2026-01-06T04:30:05.000Z', 'HR00T0001', 'TAGHR00T0001', 'Plaza, North']);
  assert.deepEqual([rows[2]!.vehicle, rows[2]!.tag], [null, null]);
  assert.deepEqual([from, to], ['2026-01-05T03:30:00.000Z', '2026-01-07T15:30:00.000Z']);
});

test('a row with unfamiliar wording is kept for a person to decide', () => {
  const [row] = readStatement(statement(refund({ at: '06-01-2026 10:00:00', id: '3', amount: 80 }))).rows;
  assert.deepEqual([row!.kind, row!.wording, row!.amount], ['unclear', 'Toll Credit Reversal', 8000]);
});

test('files that are not a whole statement are refused', () => {
  const good = statement(toll({ at: '06-01-2026 10:00:00', id: '1', amount: 80 }));
  assert.throws(() => readStatement('Date,Amount\n1,2\n'), /not the FASTag statement/);
  assert.throws(() => readStatement(good.split('\n').slice(0, 2).join('\n')), /cut short/);
  assert.throws(() => readStatement(good.replace('80.00', '90.00')), /do not add up/);
  assert.throws(() => readStatement(good.replaceAll('06-01-2026 10:00:00', '31-02-2026 10:00:00')), /row 2/);
  assert.equal(readStatement('\uFEFF' + good.replaceAll('\n', '\r\n')).rows.length, 1);
});

test('a toll goes to the trip the truck was on, and is checked near a trip change or without a trip', () => {
  const trips = [C, B, A], at = (time: string) => matchToll(time, trips);
  assert.deepEqual(at('2026-01-06T04:30:00.000Z'), { tripId: 1, check: null });
  assert.deepEqual(at('2026-01-07T12:29:59.000Z'), { tripId: 1, check: null });
  assert.deepEqual(at('2026-01-07T12:30:00.000Z'), { tripId: 1, check: 'change' }); // exactly 30 minutes before unloading
  assert.deepEqual(at('2026-01-07T13:00:00.000Z'), { tripId: 2, check: 'change' });
  assert.deepEqual(at('2026-01-09T06:10:00.000Z'), { tripId: null, check: 'change' });
  assert.deepEqual(at('2026-01-10T06:00:00.000Z'), { tripId: null, check: 'none' });
  assert.deepEqual(at('2026-02-10T06:00:00.000Z'), { tripId: 3, check: null }); // still running
});
