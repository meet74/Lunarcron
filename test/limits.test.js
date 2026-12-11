import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectLimit } from '../src/limits.js';

const now = new Date('2026-01-15T10:00:00Z'); // 05:00 Toronto

test('epoch seconds', () => {
  const r = detectLimit('Claude AI usage limit reached|1768500000', now);
  assert.equal(r.resetAt.getTime(), 1768500000 * 1000);
});

test('epoch milliseconds', () => {
  const r = detectLimit('usage limit reached|1768500000000', now);
  assert.equal(r.resetAt.getTime(), 1768500000000);
});

test('resets 3am with zone', () => {
  const r = detectLimit("You've hit your limit · resets 3am (America/Toronto)", now);
  assert.equal(r.resetAt.toISOString(), '2026-01-16T08:00:00.000Z');
  assert.equal(r.kind, 'unknown');
});

test('reset at 3pm UTC', () => {
  const r = detectLimit('Your limit will reset at 3pm (UTC)', now);
  assert.equal(r.resetAt.toISOString(), '2026-01-15T15:00:00.000Z');
});

test('minutes in the time', () => {
  const r = detectLimit('limit reached, resets 3:10am (UTC)', now);
  assert.equal(r.resetAt.toISOString(), '2026-01-16T03:10:00.000Z');
});

test('weekly and session kinds', () => {
  assert.equal(detectLimit('You have reached your weekly limit, resets 9am (UTC)', now).kind, 'weekly');
  assert.equal(detectLimit('5-hour limit reached, resets 9pm (UTC)', now).kind, 'session');
});

test('no time', () => {
  const r = detectLimit('Usage limit reached. Try again later.', now);
  assert.equal(r.resetAt, null);
});

test('invalid zone falls back to local time', () => {
  const r = detectLimit('resets 3am (Nowhere/Land)', now);
  assert.ok(r.resetAt instanceof Date);
  assert.equal(r.resetAt.getHours(), 3);
});

test('non-limit text', () => {
  assert.equal(detectLimit('Refactored the parser and ran the tests.', now), null);
  assert.equal(detectLimit('', now), null);
});

test('custom pattern is tried first', () => {
  const r = detectLimit('quota exhausted until 1768500000', now, ['exhausted until (\\d{10})']);
  assert.equal(r.resetAt.getTime(), 1768500000 * 1000);
});
