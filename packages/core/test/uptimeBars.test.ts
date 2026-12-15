import { describe, expect, it } from 'vitest';
import {
  combineDayCounts,
  daysWithOutages,
  uptimeBar,
  uptimeLevel,
} from '../src/uptime/uptimeBars.js';

describe('uptimeLevel', () => {
  it.each([
    [null, 'none'],
    [100, 'ok'],
    [99.5, 'ok'],
    [99.49, 'degraded'],
    [95, 'degraded'],
    [94.99, 'down'],
    [0, 'down'],
  ] as const)('%s → %s', (pct, level) => {
    expect(uptimeLevel(pct)).toBe(level);
  });
});

describe('combineDayCounts', () => {
  it('adds monitors together per day, oldest first', () => {
    expect(
      combineDayCounts([
        [
          { day: '2026-12-15', totalChecks: 10, okChecks: 10 },
          { day: '2026-12-14', totalChecks: 10, okChecks: 5 },
        ],
        [{ day: '2026-12-15', totalChecks: 10, okChecks: 0 }],
        [],
      ]),
    ).toEqual([
      { day: '2026-12-14', totalChecks: 10, okChecks: 5 },
      { day: '2026-12-15', totalChecks: 20, okChecks: 10 },
    ]);
  });

  it('does not change its input', () => {
    const a = [{ day: '2026-12-15', totalChecks: 1, okChecks: 1 }];
    combineDayCounts([a, a]);
    expect(a).toEqual([{ day: '2026-12-15', totalChecks: 1, okChecks: 1 }]);
  });
});

describe('uptimeBar', () => {
  it('has one segment per day, with "no data" for days without checks', () => {
    const bar = uptimeBar(
      [
        { day: '2026-12-13', totalChecks: 100, okChecks: 100 },
        { day: '2026-12-15', totalChecks: 100, okChecks: 90 },
      ],
      '2026-12-15',
      3,
    );
    expect(bar.days).toEqual([
      { day: '2026-12-13', uptime: 100, level: 'ok' },
      { day: '2026-12-14', uptime: null, level: 'none' },
      { day: '2026-12-15', uptime: 90, level: 'down' },
    ]);
    // The no-data day counts for nothing: 190 of 200 checks, not an average with 0%.
    expect(bar.uptime).toBe(95);
  });

  it('ignores days outside the window', () => {
    const bar = uptimeBar(
      [
        { day: '2026-12-01', totalChecks: 100, okChecks: 0 }, // too old
        { day: '2026-12-16', totalChecks: 100, okChecks: 0 }, // tomorrow
        { day: '2026-12-15', totalChecks: 4, okChecks: 4 },
      ],
      '2026-12-15',
      2,
    );
    expect(bar.uptime).toBe(100);
    expect(bar.days.map((d) => d.day)).toEqual(['2026-12-14', '2026-12-15']);
  });

  it('has a null uptime when nothing was checked (first run)', () => {
    const bar = uptimeBar([], '2026-12-15', 90);
    expect(bar.days).toHaveLength(90);
    expect(bar.days.every((d) => d.level === 'none')).toBe(true);
    expect(bar.uptime).toBeNull();
  });

  // A monitor paused for maintenance runs no checks, so the paused hours add nothing: the
  // day's uptime comes only from the hours it was checked.
  it('leaves paused periods out (they have no checks)', () => {
    // Checked every minute for 12 h, all fine, then paused for the rest of the day.
    const bar = uptimeBar(
      [{ day: '2026-12-15', totalChecks: 720, okChecks: 720 }],
      '2026-12-15',
      1,
    );
    expect(bar.days[0]).toEqual({ day: '2026-12-15', uptime: 100, level: 'ok' });
  });
});

describe('daysWithOutages', () => {
  it('counts amber and red days, not green or empty ones', () => {
    expect(
      daysWithOutages([
        { day: 'a', uptime: 100, level: 'ok' },
        { day: 'b', uptime: 99, level: 'degraded' },
        { day: 'c', uptime: 50, level: 'down' },
        { day: 'd', uptime: null, level: 'none' },
      ]),
    ).toBe(2);
  });
});
