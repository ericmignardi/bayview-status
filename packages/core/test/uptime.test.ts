import { describe, expect, it } from 'vitest';
import { certExpiry, mergeDayCounts, sumCounts, uptimePercent } from '../src/uptime/uptime.js';

describe('uptimePercent', () => {
  it.each([
    [{ totalChecks: 0, okChecks: 0 }, null],
    [{ totalChecks: 10, okChecks: 10 }, 100],
    [{ totalChecks: 10, okChecks: 0 }, 0],
    [{ totalChecks: 4, okChecks: 3 }, 75],
    [{ totalChecks: 3, okChecks: 2 }, 66.66],
    // Rounded down: one failure in 100,000 checks is not 100%.
    [{ totalChecks: 100_000, okChecks: 99_999 }, 99.99],
    // Bad input is clamped rather than producing >100% or negative values.
    [{ totalChecks: 5, okChecks: 9 }, 100],
    [{ totalChecks: 5, okChecks: -1 }, 0],
  ])('%o → %s', (counts, expected) => {
    expect(uptimePercent(counts)).toBe(expected);
  });
});

describe('sumCounts', () => {
  it('adds totals and ok checks', () => {
    expect(
      sumCounts([
        { totalChecks: 10, okChecks: 9 },
        { totalChecks: 5, okChecks: 5 },
      ]),
    ).toEqual({ totalChecks: 15, okChecks: 14 });
  });

  it('is zero for no days', () => {
    expect(sumCounts([])).toEqual({ totalChecks: 0, okChecks: 0 });
  });
});

describe('mergeDayCounts', () => {
  it('prefers raw counts for the same day and sorts oldest first', () => {
    const merged = mergeDayCounts(
      [
        { day: '2026-12-14', totalChecks: 1440, okChecks: 1400 },
        { day: '2026-12-12', totalChecks: 1440, okChecks: 1440 },
      ],
      [
        { day: '2026-12-15', totalChecks: 100, okChecks: 100 },
        { day: '2026-12-14', totalChecks: 1441, okChecks: 1401 },
      ],
    );
    expect(merged).toEqual([
      { day: '2026-12-12', totalChecks: 1440, okChecks: 1440 },
      { day: '2026-12-14', totalChecks: 1441, okChecks: 1401 },
      { day: '2026-12-15', totalChecks: 100, okChecks: 100 },
    ]);
  });

  it('leaves days with no data out (they count for nothing)', () => {
    expect(mergeDayCounts([], [])).toEqual([]);
  });
});

describe('certExpiry', () => {
  const now = new Date('2026-12-15T12:00:00Z');
  const inDays = (days: number, extraMs = 0) =>
    new Date(now.getTime() + days * 86_400_000 + extraMs);

  it.each([
    [inDays(90), 90, 'ok'],
    [inDays(31), 31, 'ok'],
    [inDays(30), 30, 'warning'],
    [inDays(8), 8, 'warning'],
    [inDays(7), 7, 'critical'],
    [inDays(0, 60_000), 0, 'critical'],
    [inDays(0, -60_000), -1, 'expired'],
    [inDays(-10), -10, 'expired'],
  ] as const)('%s → %i days, %s', (validTo, daysRemaining, level) => {
    expect(certExpiry(validTo, now)).toEqual({ daysRemaining, level });
  });
});
