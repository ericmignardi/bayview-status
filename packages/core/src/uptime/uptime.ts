import type { CertLevel } from '@bayview/shared';

// Uptime and certificate maths (US-06, US-20). Pure: callers pass in counts and dates.
// Paused periods need no special case: no checks run while a monitor is paused, so those
// periods simply have no results and don't count for or against uptime.

export interface CheckCounts {
  totalChecks: number;
  okChecks: number;
}

/** Check counts for one UTC calendar day. `day` is "YYYY-MM-DD". */
export interface DayCounts extends CheckCounts {
  day: string;
}

/**
 * Uptime as a percentage, rounded *down* to 2 decimals so 99.999% never shows as 100%.
 * null when there were no checks ("no data" is not the same as 0% or 100%).
 */
export function uptimePercent(counts: CheckCounts): number | null {
  if (counts.totalChecks <= 0) return null;
  const ok = Math.min(Math.max(counts.okChecks, 0), counts.totalChecks);
  return Math.floor((ok / counts.totalChecks) * 10_000) / 100;
}

export function sumCounts(days: readonly CheckCounts[]): CheckCounts {
  let totalChecks = 0;
  let okChecks = 0;
  for (const d of days) {
    totalChecks += d.totalChecks;
    okChecks += d.okChecks;
  }
  return { totalChecks, okChecks };
}

/**
 * Combines daily rollups (DailyUptime) with per-day counts from raw results. When both have
 * the same day, the raw counts win: they are the source the rollup was made from and may
 * include checks made after the rollup ran (today, for example). Sorted oldest first.
 */
export function mergeDayCounts(
  rollups: readonly DayCounts[],
  raw: readonly DayCounts[],
): DayCounts[] {
  const byDay = new Map<string, DayCounts>();
  for (const d of rollups) byDay.set(d.day, d);
  for (const d of raw) byDay.set(d.day, d);
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/** Certificate expiry thresholds from US-06 (amber at ≤ 30 days, red at ≤ 7). */
export const CERT_WARNING_DAYS = 30;
export const CERT_CRITICAL_DAYS = 7;

const DAY_MS = 86_400_000;

/**
 * Whole days left before a certificate expires (rounded down), and how worrying that is.
 * A certificate that expires later today has 0 days left and is critical; one that has
 * already expired is "expired" with a negative count.
 */
export function certExpiry(validTo: Date, now: Date): { daysRemaining: number; level: CertLevel } {
  const msLeft = validTo.getTime() - now.getTime();
  const daysRemaining = Math.floor(msLeft / DAY_MS);
  let level: CertLevel = 'ok';
  if (msLeft < 0) level = 'expired';
  else if (daysRemaining <= CERT_CRITICAL_DAYS) level = 'critical';
  else if (daysRemaining <= CERT_WARNING_DAYS) level = 'warning';
  return { daysRemaining, level };
}
