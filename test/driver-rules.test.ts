import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aroundSending, runningBalance, salaryFor, sinceStart, workedMonths } from '../lib/driver-rules.js';

const rs = (rupees: number) => rupees * 100;

test('the check in the spec gives each stated balance, ending at 2,484 rupees', () => {
  const lines = runningBalance([
    { kind: 'salary', on: '2026-01-31', amount: rs(17416) },
    { kind: 'sent', on: '2026-02-01', amount: rs(15000) },
    { kind: 'freight', on: '2026-02-02', amount: rs(6000) },
    { kind: 'refill', on: '2026-02-03', amount: rs(5568) },
    { kind: 'expense', on: '2026-02-04', amount: rs(500) }
  ]);
  assert.deepEqual(lines.map(l => l.balance), [rs(17416), rs(2416), rs(-3584), rs(1984), rs(2484)]);
});

test('lines are put in date order, and bhatta raises what is owed', () => {
  const lines = runningBalance([{ kind: 'sent', on: '2026-01-09', amount: rs(2000) }, { kind: 'bhatta', on: '2026-01-07', amount: rs(1500) }]);
  assert.deepEqual(lines.map(l => [l.kind, l.change, l.balance]), [['bhatta', rs(1500), rs(1500)], ['sent', rs(-2000), rs(-500)]]);
});

test('salary falls due on the last day of the month in India', () => {
  const history = [{ at: '2026-01-31T19:00:00.000Z', truck_id: 1 }]; // 1 February in India
  assert.deepEqual(workedMonths(history, '2026-02-27'), []);
  assert.deepEqual(workedMonths(history, '2026-02-28'), [{ on: '2026-02-28', truck_id: 1, days: 28 }]);
  assert.deepEqual(workedMonths(history, '2026-04-01').map(m => m.on), ['2026-02-28', '2026-03-31']);
});

test('a truck chosen later on the day the driver was added counts from that day', () => {
  const history = [{ at: '2026-04-01T04:00:00.000Z', truck_id: null }, { at: '2026-04-01T05:00:00.000Z', truck_id: 1 }];
  assert.deepEqual(workedMonths(history, '2026-04-30'), [{ on: '2026-04-30', truck_id: 1, days: 30 }]);
});

test('a month with two trucks is split by days, and days without a truck earn nothing', () => {
  // On truck 1 from 1 January, on truck 2 from the 11th, without a truck from the 21st.
  const history = [{ at: '2026-01-01T04:00:00.000Z', truck_id: 1 }, { at: '2026-01-10T12:00:00.000Z', truck_id: 2 }, { at: '2026-01-20T12:00:00.000Z', truck_id: null }];
  assert.deepEqual(workedMonths(history, '2026-01-31'), [{ on: '2026-01-31', truck_id: 1, days: 10 }, { on: '2026-01-31', truck_id: 2, days: 10 }]);
  assert.equal(salaryFor(rs(15500), { on: '2026-01-31', days: 10 }), rs(5000));
});

test('the balance before and after sending money leaves out what is being changed', () => {
  assert.deepEqual(aroundSending(rs(17416), rs(15000)), { before: rs(17416), after: rs(2416) });
  assert.deepEqual(aroundSending(rs(2416), rs(14000), rs(15000)), { before: rs(17416), after: rs(3416) });
});

test('a starting balance sets what is owed on its day, whatever was sent before', () => {
  const lines = runningBalance([
    { kind: 'sent', on: '2026-01-02', amount: 2000 }, { kind: 'opening', on: '2026-01-04', amount: 5000 }, { kind: 'sent', on: '2026-01-04', amount: 1000 }, { kind: 'bhatta', on: '2026-01-06', amount: 1500 }]);
  assert.deepEqual(lines.map(l => [l.change, l.balance]), [[-2000, -2000], [7000, 5000], [-1000, 4000], [1500, 5500]]);
});

test('work before the start of the records earns no salary, and a driver who was there then works from its first day', () => {
  const at = (day: string) => `${day}T06:00:00.000Z`, early = [{ at: at('2025-12-10'), truck_id: 1 }], late = [{ at: at('2026-01-05'), truck_id: null }, { at: at('2026-01-07'), truck_id: 2 }];
  assert.deepEqual(workedMonths(sinceStart(early, '2026-01-01', false), '2026-01-31'), [{ on: '2026-01-31', truck_id: 1, days: 31 }]);
  assert.deepEqual(workedMonths(sinceStart(late, '2026-01-01', true), '2026-01-31'), [{ on: '2026-01-31', truck_id: 2, days: 31 }]);
  assert.deepEqual(workedMonths(sinceStart(late, '2026-01-01', false), '2026-01-31'), [{ on: '2026-01-31', truck_id: 2, days: 24 }]);
  // Someone given a truck only in March was not on it in January.
  assert.deepEqual(workedMonths(sinceStart([{ at: at('2026-01-05'), truck_id: null }, { at: at('2026-03-10'), truck_id: 2 }], '2026-01-01', true), '2026-02-28'), []);
});
