import type { UptimeLevel } from '@bayview/shared';
import { dayRange } from '../time/localDay.js';
import { sumCounts, uptimePercent, type DayCounts } from './uptime.js';

// The 90-day uptime bars on the public status page (US-16). Pure: callers pass in per-day
// check counts (DailyUptime rollups merged with today's raw results).
//
// Paused periods need no special case: no checks run while a monitor is paused, so they
// add nothing to a day's counts. A day where nothing was checked is "no data", which is
// shown as an outline and left out of the 90-day percentage, rather than counted as
// 0% or 100%.

/** Thresholds from the design (Components page): ≥ 99.5% green, ≥ 95% amber, else red. */
export const UPTIME_OK_PERCENT = 99.5;
export const UPTIME_DEGRADED_PERCENT = 95;

export function uptimeLevel(percent: number | null): UptimeLevel {
  if (percent === null) return 'none';
  if (percent >= UPTIME_OK_PERCENT) return 'ok';
  if (percent >= UPTIME_DEGRADED_PERCENT) return 'degraded';
  return 'down';
}

export interface UptimeBarDay {
  day: string;
  uptime: number | null;
  level: UptimeLevel;
}

export interface UptimeBar {
  /** Oldest first, exactly `length` days, ending with `lastDay`. */
  days: UptimeBarDay[];
  /** Uptime over every check in the window; null if no day had data. */
  uptime: number | null;
}

/**
 * Adds up several monitors' day counts into one series per day: a service's uptime is the
 * share of all its checks that passed. Days are returned oldest first.
 */
export function combineDayCounts(series: readonly (readonly DayCounts[])[]): DayCounts[] {
  const byDay = new Map<string, DayCounts>();
  for (const days of series) {
    for (const d of days) {
      const acc = byDay.get(d.day) ?? { day: d.day, totalChecks: 0, okChecks: 0 };
      acc.totalChecks += d.totalChecks;
      acc.okChecks += d.okChecks;
      byDay.set(d.day, acc);
    }
  }
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/** One bar: a segment for each of the `length` days ending `lastDay`. Days outside are ignored. */
export function uptimeBar(
  counts: readonly DayCounts[],
  lastDay: string,
  length: number,
): UptimeBar {
  const byDay = new Map(counts.map((c) => [c.day, c]));
  const window = dayRange(lastDay, length);
  const inWindow: DayCounts[] = [];
  const days = window.map((day) => {
    const c = byDay.get(day);
    if (c) inWindow.push(c);
    const uptime = c ? uptimePercent(c) : null;
    return { day, uptime, level: uptimeLevel(uptime) };
  });
  return { days, uptime: uptimePercent(sumCounts(inWindow)) };
}

/** Days below the green threshold, for the bar's text alternative ("1 day with outages"). */
export function daysWithOutages(days: readonly UptimeBarDay[]): number {
  return days.filter((d) => d.level === 'degraded' || d.level === 'down').length;
}
