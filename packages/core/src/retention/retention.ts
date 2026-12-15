import { addDays, localDay, localHour } from '../time/localDay.js';

// When the retention job (US-20) runs, and what it keeps. Pure: the worker passes in the
// clock, the last run time and the time zone; the SQL lives in apps/worker/src/jobs.

/** Local hour of the nightly run (PLAN Phase 5: "runs at 02:00 local"). */
export const RETENTION_RUN_HOUR = 2;

/**
 * The night a moment belongs to: the local day, or the day before if it's still earlier
 * than the run hour. 01:30 on Dec 16 belongs to the run of Dec 15; 02:00 starts Dec 16's.
 */
function scheduleDay(at: Date, timeZone: string, runHour: number): string {
  const day = localDay(at, timeZone);
  return localHour(at, timeZone) < runHour ? addDays(day, -1) : day;
}

/**
 * True when the job should run now: it has never run, or the last run was before the most
 * recent 02:00. This also covers "on startup if missed": if the machine was off at 02:00,
 * the first check after it starts sees an older last run and runs straight away.
 */
export function isRetentionDue(
  lastRunAt: Date | null,
  now: Date,
  timeZone: string,
  runHour = RETENTION_RUN_HOUR,
): boolean {
  if (lastRunAt === null) return true;
  return scheduleDay(now, timeZone, runHour) > scheduleDay(lastRunAt, timeZone, runHour);
}

/**
 * The first local day whose raw results are kept. With 14 days of retention on Dec 15,
 * results from Dec 1 onward stay (today plus 14 full days); anything older is purged once
 * it has been rolled up.
 */
export function retentionCutoffDay(now: Date, retentionDays: number, timeZone: string): string {
  return addDays(localDay(now, timeZone), -retentionDays);
}
