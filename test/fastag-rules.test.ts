import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coversTrip, matchToll, readStatement, settle, updatePlace } from '../lib/fastag-rules.ts';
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

test('a settled toll stays where a person put it, and is asked about again only when the trips say something new', () => {
  const at = '2026-01-07T13:10:00.000Z', alone = [A], settled = settle(at, alone, 1); // ten minutes after trip 1 ended
  assert.deepEqual([settled.tripId, settled.check], [1, null]);
  assert.deepEqual(updatePlace(at, alone, settled), settled);
  // The next trip begins where the first ended, so the times now point to it. The answer stays, with a question.
  const later = updatePlace(at, [B, A], settled);
  assert.deepEqual([later.tripId, later.autoTripId, later.check], [1, 2, 'moved']);
  assert.equal(updatePlace(at, [B, A], settle(at, [B, A], 1)).check, null);
  // Put back to Running and unloaded again at the same time: the question goes away by itself.
  assert.deepEqual(updatePlace(at, alone, updatePlace(at, [{ ...A, ended_at: null }], settled)), settled);
  // The chosen trip moved a month away.
  assert.equal(updatePlace(at, [{ id: 1, started_at: '2026-02-05T02:30:00.000Z', ended_at: '2026-02-07T13:00:00.000Z' }], settled).check, 'moved');
  // The chosen trip is no longer on this truck, so the times decide.
  assert.deepEqual(updatePlace(at, [B], settled), { tripId: 2, autoTripId: 2, check: 'change', settled: null });
  // The times come round to the person's answer.
  assert.equal(updatePlace('2026-01-07T12:50:00.000Z', [{ ...A, ended_at: '2026-01-07T11:30:00.000Z' }], settle('2026-01-07T12:50:00.000Z', alone, null)).check, null);
});

test('statements cover a trip from its start until two days after it ended, with no missing week between them', () => {
  const day = (d: number, hour = 0) => new Date(Date.UTC(2026, 0, d, hour)).toISOString();
  const trip = [day(5), day(7)] as const, files = (...spans: [number, number][]) => spans.map(([from, to]) => ({ covers_from: day(from, 6), covers_to: day(to, 6) }));
  assert.equal(coversTrip(...trip, []), false);
  assert.equal(coversTrip(...trip, files([1, 9])), true);
  assert.equal(coversTrip(...trip, files([1, 8])), false, 'late tolls may be missing');
  assert.equal(coversTrip(...trip, files([7, 12])), false, 'the first days are missing');
  assert.equal(coversTrip(...trip, files([5, 9])), false, 'the first six hours are missing');
  assert.equal(coversTrip(...trip, files([6, 9], [1, 5])), true, 'two weekly files, in any order');
  assert.equal(coversTrip(...trip, files([1, 5], [7, 12])), false, 'the days between the files are missing');
});
