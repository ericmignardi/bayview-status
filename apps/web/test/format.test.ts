import { describe, expect, it } from 'vitest';
import {
  formatAgo,
  formatDateTime,
  formatDuration,
  formatLatency,
  formatLogTime,
  formatShortDay,
  formatUpdateTime,
  formatUptime,
  formatUptimeFixed,
  formatWeekdayDay,
  initials,
  torontoDay,
} from '../src/lib/format.js';

// 2026-12-15 is in EST (UTC-5).
const now = new Date('2026-12-15T20:00:00Z'); // 3:00 PM in Toronto

describe('formatDateTime (America/Toronto)', () => {
  it('shows "Today" for the same Toronto day', () => {
    expect(formatDateTime('2026-12-15T18:58:00Z', now)).toBe('Today 1:58 PM');
  });

  it('uses the Toronto date, not UTC: 03:00 UTC on the 15th is still the 14th', () => {
    expect(formatDateTime('2026-12-15T03:00:00Z', now)).toBe('Dec 14 · 10:00 PM');
  });

  it('says Never for null', () => {
    expect(formatDateTime(null, now)).toBe('Never');
  });
});

describe('formatLogTime', () => {
  it('shows seconds for today and a date otherwise', () => {
    expect(formatLogTime('2026-12-15T19:41:07Z', now)).toBe('2:41:07 PM');
    expect(formatLogTime('2026-12-14T21:02:00Z', now)).toBe('Dec 14 · 4:02 PM');
  });
});

describe('initials', () => {
  it.each([
    ['Eric Mignardi', 'EM'],
    ['Jordan P.', 'JP'],
    ['tess', 'TE'],
    ['  Ada  Byron  Lovelace ', 'AL'],
  ])('%s → %s', (name, expected) => {
    expect(initials(name)).toBe(expected);
  });
});

describe('formatAgo', () => {
  const base = Date.parse('2026-12-15T20:00:00Z');
  it.each([
    [null, 'Never'],
    ['2026-12-15T20:00:00Z', 'just now'],
    ['2026-12-15T19:59:48Z', '12 s ago'],
    ['2026-12-15T19:56:00Z', '4 min ago'],
    ['2026-12-15T17:00:00Z', '3 h ago'],
    ['2026-12-13T20:00:00Z', '2 d ago'],
    ['2026-12-15T20:00:09Z', 'just now'], // slightly in the future (clock skew)
  ])('%s → %s', (iso, expected) => {
    expect(formatAgo(iso, base)).toBe(expected);
  });
});

describe('formatLatency and formatUptime', () => {
  it.each([
    [null, '—'],
    [38, '38 ms'],
    [999.6, '1000 ms'],
    [1240, '1.24 s'],
    [10_000, '10 s'],
  ])('latency %s → %s', (ms, expected) => {
    expect(formatLatency(ms)).toBe(expected);
  });

  it.each([
    [null, '—'],
    [100, '100%'],
    [99.95, '99.95%'],
    [75, '75%'],
    [66.66, '66.66%'],
  ])('uptime %s → %s', (pct, expected) => {
    expect(formatUptime(pct)).toBe(expected);
  });
});

describe('formatDuration', () => {
  it.each([
    [null, '—'],
    [0, '< 1 min'],
    [59_999, '< 1 min'],
    [3 * 60_000, '3 min'],
    [60 * 60_000, '1 h'],
    [(5 * 60 + 9) * 60_000, '5 h 9 min'],
    [48 * 3_600_000, '2 d'],
    [(2 * 24 + 4) * 3_600_000 + 30 * 60_000, '2 d 4 h'],
  ])('%s ms → %s', (ms, text) => {
    expect(formatDuration(ms)).toBe(text);
  });
});

describe('public status page formats', () => {
  it('torontoDay uses the Toronto date: 8 PM on the 15th is still the 15th', () => {
    expect(torontoDay('2026-12-16T01:00:00Z')).toBe('2026-12-15');
  });

  it('formats day strings without shifting them, whatever the browser zone', () => {
    expect(formatShortDay('2026-09-17')).toBe('Sep 17');
    expect(formatWeekdayDay('2026-10-29')).toBe('Thu, Oct 29');
  });

  it.each([
    [100, '100.00%'],
    [99.96, '99.96%'],
    [0, '0.00%'],
    [null, 'No data'],
  ])('formatUptimeFixed(%s) → %s', (pct, expected) => {
    expect(formatUptimeFixed(pct)).toBe(expected);
  });

  it('formatUpdateTime says "Today" for today and the weekday otherwise', () => {
    expect(formatUpdateTime('2026-12-15T19:41:00Z', now)).toBe('Today · 2:41 PM');
    expect(formatUpdateTime('2026-12-11T16:45:00Z', now)).toBe('Fri, Dec 11 · 11:45 AM');
  });
});
