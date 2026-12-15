import type { DayCounts } from '@bayview/core';
import { Prisma, type PrismaClient } from '@bayview/db';

// Read-side SQL for the dashboard and monitor detail. Aggregation happens in Postgres so
// the API never loads thousands of raw results (50 monitors × 20 s × 24 h ≈ 216k rows).
// Every query takes `now` from the caller, so a test can pin the clock.

type Db = Pick<PrismaClient, '$queryRaw'>;

const HOUR_MS = 3_600_000;

export interface CountsRow {
  monitorId: string;
  total: number;
  ok: number;
}

/** Total and successful checks per monitor since `since`. */
export async function countsSince(
  db: Db,
  since: Date,
  monitorIds?: string[],
): Promise<CountsRow[]> {
  const filter =
    monitorIds === undefined
      ? Prisma.empty
      : Prisma.sql`AND "monitorId" = ANY(${monitorIds}::uuid[])`;
  return db.$queryRaw<CountsRow[]>`
    SELECT "monitorId", count(*)::int AS total, (count(*) FILTER (WHERE ok))::int AS ok
    FROM "CheckResult"
    WHERE "checkedAt" >= ${since} ${filter}
    GROUP BY "monitorId"`;
}

/**
 * 24 hourly latency averages per monitor (oldest first), successful checks only, so a
 * 10-second timeout doesn't flatten the rest of the line. null = no successful checks.
 */
export async function hourlySparklines(db: Db, now: Date): Promise<Map<string, (number | null)[]>> {
  const since = new Date(now.getTime() - 24 * HOUR_MS);
  const rows = await db.$queryRaw<{ monitorId: string; hoursAgo: number; avg: number }[]>`
    SELECT "monitorId",
           floor(extract(epoch FROM (${now}::timestamptz - "checkedAt")) / 3600)::int AS "hoursAgo",
           round(avg("latencyMs"))::int AS avg
    FROM "CheckResult"
    WHERE "checkedAt" > ${since} AND "checkedAt" <= ${now} AND ok
    GROUP BY 1, 2`;
  const lines = new Map<string, (number | null)[]>();
  for (const r of rows) {
    if (r.hoursAgo < 0 || r.hoursAgo > 23) continue;
    let line = lines.get(r.monitorId);
    if (!line) lines.set(r.monitorId, (line = Array<number | null>(24).fill(null)));
    line[23 - r.hoursAgo] = r.avg;
  }
  return lines;
}

/** Latency of each monitor's most recent check (one index lookup per monitor). */
export async function lastLatencies(db: Db): Promise<Map<string, number>> {
  const rows = await db.$queryRaw<{ id: string; latencyMs: number }[]>`
    SELECT m.id, r."latencyMs"
    FROM "Monitor" m
    CROSS JOIN LATERAL (
      SELECT "latencyMs" FROM "CheckResult"
      WHERE "monitorId" = m.id ORDER BY "checkedAt" DESC LIMIT 1
    ) r`;
  return new Map(rows.map((r) => [r.id, r.latencyMs]));
}

/** Per-UTC-day counts for one monitor from raw results, from `sinceDay` (YYYY-MM-DD). */
export async function rawDayCounts(
  db: Db,
  monitorId: string,
  sinceDay: string,
): Promise<DayCounts[]> {
  return db.$queryRaw<DayCounts[]>`
    SELECT to_char(("checkedAt" AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS day,
           count(*)::int AS "totalChecks", (count(*) FILTER (WHERE ok))::int AS "okChecks"
    FROM "CheckResult"
    WHERE "monitorId" = ${monitorId}::uuid
      AND "checkedAt" >= (${sinceDay}::date)::timestamp AT TIME ZONE 'UTC'
    GROUP BY 1`;
}

/** Daily rollups (written by the Phase 5 retention job) for one monitor from `sinceDay`. */
export async function rollupDayCounts(
  db: Db,
  monitorId: string,
  sinceDay: string,
): Promise<DayCounts[]> {
  return db.$queryRaw<DayCounts[]>`
    SELECT to_char(day, 'YYYY-MM-DD') AS day, "totalChecks", "okChecks"
    FROM "DailyUptime"
    WHERE "monitorId" = ${monitorId}::uuid AND day >= ${sinceDay}::date`;
}

export interface TlsRow {
  validTo: string;
  subject: string | null;
  issuer: string | null;
}

/** Certificate facts from the newest check in the last 7 days that recorded one. */
export async function latestCertificate(
  db: Db,
  monitorId: string,
  now: Date,
): Promise<TlsRow | null> {
  const since = new Date(now.getTime() - 7 * 24 * HOUR_MS);
  const [row] = await db.$queryRaw<{ tls: Partial<TlsRow> | null }[]>`
    SELECT details -> 'tls' AS tls FROM "CheckResult"
    WHERE "monitorId" = ${monitorId}::uuid AND "checkedAt" >= ${since}
      AND details -> 'tls' IS NOT NULL
    ORDER BY "checkedAt" DESC LIMIT 1`;
  const tls = row?.tls;
  if (!tls || typeof tls.validTo !== 'string' || Number.isNaN(Date.parse(tls.validTo))) return null;
  return { validTo: tls.validTo, subject: tls.subject ?? null, issuer: tls.issuer ?? null };
}

export interface LatencyBucketRow {
  at: Date;
  avgLatencyMs: number | null;
  checks: number;
  failures: number;
}

/** Fixed-size time buckets for the latency chart (only buckets that had checks). */
export async function latencyBuckets(
  db: Db,
  monitorId: string,
  since: Date,
  now: Date,
  bucketSec: number,
): Promise<LatencyBucketRow[]> {
  return db.$queryRaw<LatencyBucketRow[]>`
    SELECT to_timestamp(floor(extract(epoch FROM "checkedAt") / ${bucketSec}) * ${bucketSec}) AS at,
           (round(avg("latencyMs") FILTER (WHERE ok)))::int AS "avgLatencyMs",
           count(*)::int AS checks,
           (count(*) FILTER (WHERE NOT ok))::int AS failures
    FROM "CheckResult"
    WHERE "monitorId" = ${monitorId}::uuid AND "checkedAt" >= ${since} AND "checkedAt" <= ${now}
    GROUP BY 1 ORDER BY 1`;
}
