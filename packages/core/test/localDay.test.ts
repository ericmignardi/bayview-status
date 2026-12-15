import { describe, expect, it } from 'vitest';
import { addDays, dayRange, localDay, localHour, localTimeToUtc } from '../src/time/localDay.js';

const TZ = 'America/Toronto';

describe('localDay / localHour', () => {
  it.each([
    // 8 PM in Toronto (EST, UTC−5) is already the next day in UTC.
    ['2026-12-16T01:00:00Z', '2026-12-15', 20],
    ['2026-12-15T05:00:00Z', '2026-12-15', 0],
    ['2026-12-15T04:59:59Z', '2026-12-14', 23],
    // Summer time (EDT, UTC−4).
    ['2026-07-01T03:59:00Z', '2026-06-30', 23],
    ['2026-07-01T04:00:00Z', '2026-07-01', 0],
  ])('%s is %s, hour %i in Toronto', (iso, day, hour) => {
    expect(localDay(new Date(iso), TZ)).toBe(day);
    expect(localHour(new Date(iso), TZ)).toBe(hour);
  });

  it('uses the given time zone', () => {
    expect(localDay(new Date('2026-12-16T01:00:00Z'), 'UTC')).toBe('2026-12-16');
  });
});

describe('addDays', () => {
  it.each([
    ['2026-12-15', 1, '2026-12-16'],
    ['2026-12-31', 1, '2027-01-01'],
    ['2026-03-01', -1, '2026-02-28'],
    ['2028-03-01', -1, '2028-02-29'],
    // Across the daylight-saving change: still one calendar day per step.
    ['2026-03-07', 2, '2026-03-09'],
    ['2026-12-15', -14, '2026-12-01'],
    ['2026-12-15', 0, '2026-12-15'],
  ])('%s %+i → %s', (day, n, expected) => {
    expect(addDays(day, n)).toBe(expected);
  });
});

describe('dayRange', () => {
  it('lists days oldest first, ending with the last day', () => {
    expect(dayRange('2027-01-01', 3)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01']);
  });

  it('is 90 long for the uptime bar', () => {
    const days = dayRange('2026-12-15', 90);
    expect(days).toHaveLength(90);
    expect(days[0]).toBe('2026-09-17');
    expect(new Set(days).size).toBe(90);
  });
});

describe('localTimeToUtc', () => {
  it.each([
    // Winter (EST, UTC−5) and summer (EDT, UTC−4).
    ['2026-12-15', 9 * 60 + 12, '2026-12-15T14:12:00.000Z'],
    ['2026-07-01', 0, '2026-07-01T04:00:00.000Z'],
    // 23:30 on Dec 15 in Toronto is already Dec 16 in UTC.
    ['2026-12-15', 23 * 60 + 30, '2026-12-16T04:30:00.000Z'],
    // Days the clocks change (Mar 8 and Nov 1, 2026).
    ['2026-03-08', 12 * 60, '2026-03-08T16:00:00.000Z'],
    ['2026-11-01', 12 * 60, '2026-11-01T17:00:00.000Z'],
  ])('%s + %i min in Toronto is %s', (day, minutes, iso) => {
    expect(localTimeToUtc(day, minutes, TZ).toISOString()).toBe(iso);
  });

  it('round-trips with localDay and localHour', () => {
    const at = localTimeToUtc('2026-09-17', 2 * 60 + 5, TZ);
    expect(localDay(at, TZ)).toBe('2026-09-17');
    expect(localHour(at, TZ)).toBe(2);
  });

  it('works in UTC', () => {
    expect(localTimeToUtc('2026-12-15', 90, 'UTC').toISOString()).toBe('2026-12-15T01:30:00.000Z');
  });
});
