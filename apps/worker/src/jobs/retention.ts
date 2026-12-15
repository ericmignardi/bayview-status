import { isRetentionDue, localDay, retentionCutoffDay } from '@bayview/core';
import type { PrismaClient } from '@bayview/db';
import {
  RETENTION_LAST_RUN_KEY,
  retentionRunValueSchema,
  type RetentionRunValue,
} from '@bayview/shared';
import type { Logger } from 'pino';

// Data retention (US-20): roll raw CheckResults up into DailyUptime, then delete raw results
// older than RETENTION_DAYS. Days are calendar days in Bayview's time zone (TZ), the same
// days the 90-day bars show.

export interface RetentionOptions {
  retentionDays: number;
  timeZone: string;
}

/** How often the worker asks "is a run due?". Cheap: one AppSetting read. */
export const RETENTION_CHECK_INTERVAL_MS = 5 * 60_000;

/** Long enough for a few million rows; Prisma's default of 5 s is meant for small writes. */
const TRANSACTION_TIMEOUT_MS = 10 * 60_000;

/**
 * Runs the job once, in one transaction:
 * 1. Upserts a DailyUptime row for every monitor and every *complete* local day (before
 *    today) that still has raw results. Re-running recomputes the same numbers, so a
 *    second run, or a run after a crash, is harmless.
 * 2. Deletes raw results from before the cut-off day. Those days were all complete, so
 *    step 1 has just rolled them up: nothing is deleted without its rollup.
 * 3. Records what it did in AppSetting (`retention.lastRunAt`).
 *
 * Average latency counts successful checks only, like the dashboard sparkline, so a
 * 10-second timeout doesn't drown out a day of 20 ms responses.
 */
export async function runRetention(
  prisma: PrismaClient,
  opts: RetentionOptions,
  now: Date = new Date(),
): Promise<RetentionRunValue> {
  const tz = opts.timeZone;
  const today = localDay(now, tz);
  const cutoffDay = retentionCutoffDay(now, opts.retentionDays, tz);

  return prisma.$transaction(
    async (tx) => {
      // `day::date::timestamp AT TIME ZONE tz` is the instant local midnight starts, so both
      // statements can use the index on "checkedAt" (DST is handled by Postgres).
      const rolledUpDays = await tx.$executeRaw`
        INSERT INTO "DailyUptime" ("monitorId", day, "totalChecks", "okChecks", "avgLatencyMs")
        SELECT "monitorId",
               ("checkedAt" AT TIME ZONE ${tz})::date,
               count(*)::int,
               (count(*) FILTER (WHERE ok))::int,
               coalesce(round(avg("latencyMs") FILTER (WHERE ok)), 0)::int
        FROM "CheckResult"
        WHERE "checkedAt" < (${today}::date)::timestamp AT TIME ZONE ${tz}
        GROUP BY 1, 2
        ON CONFLICT ("monitorId", day) DO UPDATE SET
          "totalChecks" = EXCLUDED."totalChecks",
          "okChecks" = EXCLUDED."okChecks",
          "avgLatencyMs" = EXCLUDED."avgLatencyMs"`;

      const purgedResults = await tx.$executeRaw`
        DELETE FROM "CheckResult"
        WHERE "checkedAt" < (${cutoffDay}::date)::timestamp AT TIME ZONE ${tz}`;

      const value: RetentionRunValue = {
        at: now.toISOString(),
        cutoffDay,
        rolledUpDays,
        purgedResults,
      };
      await tx.appSetting.upsert({
        where: { key: RETENTION_LAST_RUN_KEY },
        create: { key: RETENTION_LAST_RUN_KEY, value },
        update: { value },
      });
      return value;
    },
    { timeout: TRANSACTION_TIMEOUT_MS, maxWait: 30_000 },
  );
}

/** When the job last ran, or null if never (or the stored value is unreadable). */
export async function lastRetentionRun(prisma: PrismaClient): Promise<Date | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: RETENTION_LAST_RUN_KEY } });
  const parsed = retentionRunValueSchema.safeParse(row?.value);
  return parsed.success ? new Date(parsed.data.at) : null;
}

export interface RetentionJobOptions extends RetentionOptions {
  prisma: PrismaClient;
  log: Pick<Logger, 'info' | 'error'>;
  intervalMs?: number;
  now?: () => Date;
}

/**
 * Checks straight away (so a run missed while the machine was off happens on startup)
 * and then every 5 minutes; runs the job when the last run was before the latest 02:00
 * local. A failure is logged and tried again at the next check; it never stops the worker.
 * Returns a stop function that waits for a run in progress to finish.
 */
export function startRetentionJob(opts: RetentionJobOptions): () => Promise<void> {
  const clock = opts.now ?? (() => new Date());
  let running: Promise<void> | null = null;

  const tick = async () => {
    const now = clock();
    if (!isRetentionDue(await lastRetentionRun(opts.prisma), now, opts.timeZone)) return;
    const result = await runRetention(opts.prisma, opts, now);
    opts.log.info(result, 'retention job finished');
  };

  const check = () => {
    if (running) return; // a long run is still going; the next check will look again
    running = tick()
      .catch((err: unknown) => opts.log.error({ err }, 'retention job failed'))
      .finally(() => {
        running = null;
      });
  };

  check();
  const timer = setInterval(check, opts.intervalMs ?? RETENTION_CHECK_INTERVAL_MS);
  return async () => {
    clearInterval(timer);
    await running;
  };
}
