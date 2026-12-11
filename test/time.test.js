import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatDuration, isValidZone, nextOccurrence, nextWallTime, parseClock, zonedTimeToUtc } from '../src/time.js';

test('parseClock accepts common formats', () => {
  assert.deepEqual(parseClock('3:10'), { hour: 3, minute: 10 });
  assert.deepEqual(parseClock('03:10'), { hour: 3, minute: 10 });
  assert.deepEqual(parseClock('15:30'), { hour: 15, minute: 30 });
  assert.deepEqual(parseClock('3am'), { hour: 3, minute: 0 });
  assert.deepEqual(parseClock('3:10am'), { hour: 3, minute: 10 });
  assert.deepEqual(parseClock('12am'), { hour: 0, minute: 0 });
  assert.deepEqual(parseClock('12pm'), { hour: 12, minute: 0 });
  assert.deepEqual(parseClock('11:45 PM'), { hour: 23, minute: 45 });
});

test('parseClock rejects bad input', () => {
  for (const bad of ['', 'abc', '25:00', '3', '13pm', '0am', '10:75', null]) {
    assert.equal(parseClock(bad), null, String(bad));
  }
});

test('nextOccurrence rolls over midnight', () => {
  const now = new Date(2026, 0, 10, 23, 30, 0);
  const at = nextOccurrence({ hour: 3, minute: 10 }, now);
  assert.equal(at.getDate(), 11);
  assert.equal(at.getHours(), 3);
  assert.equal(at.getMinutes(), 10);
  const same = nextOccurrence({ hour: 23, minute: 30 }, now);
  assert.equal(same.getDate(), 11);
  const later = nextOccurrence({ hour: 23, minute: 45 }, now);
  assert.equal(later.getDate(), 10);
});

test('zoned conversion for Toronto, Kolkata and UTC', () => {
  assert.equal(
    zonedTimeToUtc({ year: 2026, month: 1, day: 15, hour: 3, minute: 0 }, 'America/Toronto').toISOString(),
    '2026-01-15T08:00:00.000Z',
  );
  assert.equal(
    zonedTimeToUtc({ year: 2026, month: 7, day: 15, hour: 3, minute: 0 }, 'America/Toronto').toISOString(),
    '2026-07-15T07:00:00.000Z',
  );
  assert.equal(
    zonedTimeToUtc({ year: 2026, month: 1, day: 15, hour: 9, minute: 30 }, 'Asia/Kolkata').toISOString(),
    '2026-01-15T04:00:00.000Z',
  );
  assert.equal(
    zonedTimeToUtc({ year: 2026, month: 1, day: 15, hour: 9, minute: 30 }, 'UTC').toISOString(),
    '2026-01-15T09:30:00.000Z',
  );
});

test('nextWallTime picks the next occurrence in the zone', () => {
  const now = new Date('2026-01-15T10:00:00Z'); // 05:00 in Toronto
  assert.equal(nextWallTime({ hour: 6, minute: 0 }, 'America/Toronto', now).toISOString(), '2026-01-15T11:00:00.000Z');
  assert.equal(nextWallTime({ hour: 3, minute: 0 }, 'America/Toronto', now).toISOString(), '2026-01-16T08:00:00.000Z');
  assert.equal(nextWallTime({ hour: 15, minute: 0 }, 'UTC', now).toISOString(), '2026-01-15T15:00:00.000Z');
});

test('DST: wall time after the spring change uses the new offset', () => {
  // Toronto springs forward on 2026-03-08 at 02:00
  const now = new Date('2026-03-08T04:00:00Z'); // 23:00 on Mar 7 local
  assert.equal(nextWallTime({ hour: 3, minute: 0 }, 'America/Toronto', now).toISOString(), '2026-03-08T07:00:00.000Z');
});

test('isValidZone and formatDuration', () => {
  assert.equal(isValidZone('America/Toronto'), true);
  assert.equal(isValidZone('Not/AZone'), false);
  assert.equal(formatDuration(30000), '30s');
  assert.equal(formatDuration(45 * 60000), '45m');
  assert.equal(formatDuration(135 * 60000), '2h 15m');
  assert.equal(formatDuration(2 * 3600000), '2h');
});
