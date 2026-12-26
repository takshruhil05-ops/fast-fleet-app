import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coverFrom, paperState } from '../lib/paper-rules.js';

const paper = { expires_on: '2026-01-31', active: true, remind_days: 15, red_days: 7 };

test('a reminder appears 15 days before expiry, turns red for the last 7, and stays once expired', () => {
  const on = (day: string) => paperState(paper, day);
  assert.deepEqual(['2026-01-15', '2026-01-16', '2026-01-23', '2026-01-24', '2026-01-31', '2026-02-01', '2027-02-01'].map(on), [null, 'soon', 'soon', 'red', 'red', 'expired', 'expired']);
});

test('each paper can have its own days', () => {
  const own = { ...paper, remind_days: 30, red_days: 0 };
  assert.deepEqual(['2025-12-31', '2026-01-01', '2026-01-30'].map(day => paperState(own, day)), [null, 'soon', 'soon']);
});

test('no date, or turned off, means no reminder', () => {
  assert.equal(paperState({ ...paper, expires_on: null }, '2026-02-10'), null);
  assert.equal(paperState({ ...paper, active: false }, '2026-02-10'), null);
});

test('a renewal covers from the day after the old date, or from the day it was renewed if that is later', () => {
  assert.equal(coverFrom('2026-01-31', '2026-01-20'), '2026-02-01');
  assert.equal(coverFrom('2026-01-31', '2026-03-05'), '2026-03-05');
  assert.equal(coverFrom(null, '2026-03-05'), '2026-03-05');
});
