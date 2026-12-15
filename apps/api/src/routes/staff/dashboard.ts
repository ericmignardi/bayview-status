import {
  addDays,
  certExpiry,
  localDay,
  mergeDayCounts,
  serviceStatus,
  sumCounts,
  uptimePercent,
} from '@bayview/core';
import type { PrismaClient } from '@bayview/db';
import {
  CHECKER_OFFLINE_AFTER_MS,
  WORKER_HEARTBEAT_KEY,
  describeTarget,
  heartbeatValueSchema,
  idParamsSchema,
  latencyQuerySchema,
  type CheckResultListResponse,
  type CheckerState,
  type DashboardResponse,
  type LatencySeriesResponse,
  type MonitorStatsResponse,
} from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import {
  countsSince,
  hourlySparklines,
  lastLatencies,
  latencyBuckets,
  latestCertificate,
  rawDayCounts,
  rollupDayCounts,
} from '../../lib/stats.js';
import { incidentSummarySelect, toIncidentSummary } from '../../lib/incidentDto.js';
import { requireAuth } from '../../plugins/auth.js';
import { notFound } from '../../plugins/errors.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const RESULTS_SHOWN = 50;

export interface DashboardRouteOptions {
  prisma: PrismaClient;
  /** Bayview's time zone (TZ): 30-day uptime counts calendar days there. */
  timeZone: string;
  /** Swappable for tests. */
  now?: () => Date;
}

/** Reads the worker heartbeat; offline if missing, unreadable or older than 2 minutes. */
export async function checkerState(prisma: PrismaClient, now: Date): Promise<CheckerState> {
  const row = await prisma.appSetting.findUnique({ where: { key: WORKER_HEARTBEAT_KEY } });
  const parsed = heartbeatValueSchema.safeParse(row?.value);
  if (!parsed.success) return { heartbeatAt: null, offline: true };
  const age = now.getTime() - Date.parse(parsed.data.at);
  return { heartbeatAt: parsed.data.at, offline: age > CHECKER_OFFLINE_AFTER_MS };
}

/** US-05 dashboard and US-06 monitor detail. Any signed-in staff member can read them. */
export function dashboardRoutes(app: FastifyInstance, opts: DashboardRouteOptions): void {
  const { prisma } = opts;
  const clock = opts.now ?? (() => new Date());
  const staff = { preHandler: requireAuth };

  async function monitorOr404(id: string) {
    const monitor = await prisma.monitor.findUnique({
      where: { id },
      select: { id: true, type: true },
    });
    if (!monitor) throw notFound('Monitor not found');
    return monitor;
  }

  app.get('/api/dashboard', staff, async (): Promise<DashboardResponse> => {
    const now = clock();
    const [groups, counts, sparklines, latencies, checker, pinned] = await Promise.all([
      prisma.serviceGroup.findMany({
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        include: {
          services: {
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
            include: { monitors: { orderBy: { name: 'asc' } } },
          },
        },
      }),
      countsSince(prisma, new Date(now.getTime() - DAY_MS)),
      hourlySparklines(prisma, now),
      lastLatencies(prisma),
      checkerState(prisma, now),
      prisma.incident.findMany({
        where: { status: { not: 'RESOLVED' }, acknowledgedAt: null },
        orderBy: { startedAt: 'asc' },
        select: incidentSummarySelect,
      }),
    ]);
    const countsById = new Map(counts.map((c) => [c.monitorId, c]));

    return {
      generatedAt: now.toISOString(),
      checker,
      pinnedIncidents: pinned.map(toIncidentSummary),
      groups: groups.map((g) => ({
        id: g.id,
        name: g.name,
        services: g.services.map((s) => ({
          id: s.id,
          name: s.name,
          isPublic: s.isPublic,
          // Disabled monitors aren't checked, so they don't count toward the service.
          status: serviceStatus(s.monitors.filter((m) => m.enabled).map((m) => m.status)),
          monitors: s.monitors.map((m) => {
            const c = countsById.get(m.id);
            return {
              id: m.id,
              name: m.name,
              type: m.type,
              target: describeTarget(m.type, m.config),
              status: m.status,
              enabled: m.enabled,
              lastCheckedAt: m.lastCheckedAt?.toISOString() ?? null,
              lastLatencyMs: latencies.get(m.id) ?? null,
              uptime24h: uptimePercent({ totalChecks: c?.total ?? 0, okChecks: c?.ok ?? 0 }),
              sparkline: sparklines.get(m.id) ?? Array<number | null>(24).fill(null),
            };
          }),
        })),
      })),
    };
  });

  app.get('/api/monitors/:id/stats', staff, async (request): Promise<MonitorStatsResponse> => {
    const { id } = idParamsSchema.parse(request.params);
    const monitor = await monitorOr404(id);
    const now = clock();
    // 30 d = today and the 29 local days before it: rollups for older days, raw for recent ones.
    const since30Day = addDays(localDay(now, opts.timeZone), -29);

    const [[c24], [c7], rollups, raw, tls] = await Promise.all([
      countsSince(prisma, new Date(now.getTime() - DAY_MS), [id]),
      countsSince(prisma, new Date(now.getTime() - 7 * DAY_MS), [id]),
      rollupDayCounts(prisma, [id], since30Day),
      rawDayCounts(prisma, [id], since30Day, opts.timeZone),
      monitor.type === 'HTTP' || monitor.type === 'LDAP'
        ? latestCertificate(prisma, id, now)
        : Promise.resolve(null),
    ]);
    const pct = (c: { total: number; ok: number } | undefined) =>
      uptimePercent({ totalChecks: c?.total ?? 0, okChecks: c?.ok ?? 0 });

    return {
      uptime: {
        h24: pct(c24),
        d7: pct(c7),
        d30: uptimePercent(sumCounts(mergeDayCounts(rollups, raw))),
      },
      cert: tls
        ? {
            validTo: new Date(tls.validTo).toISOString(),
            subject: tls.subject,
            issuer: tls.issuer,
            ...certExpiry(new Date(tls.validTo), now),
          }
        : null,
    };
  });

  app.get('/api/monitors/:id/latency', staff, async (request): Promise<LatencySeriesResponse> => {
    const { id } = idParamsSchema.parse(request.params);
    const { range } = latencyQuerySchema.parse(request.query);
    await monitorOr404(id);
    const now = clock();
    // ~288 points for 24 h (5-minute buckets), 168 for 7 d (hourly).
    const bucketSec = range === '24h' ? 300 : 3600;
    const since = new Date(now.getTime() - (range === '24h' ? DAY_MS : 7 * DAY_MS));

    const [points, events] = await Promise.all([
      latencyBuckets(prisma, id, since, now, bucketSec),
      prisma.statusEvent.findMany({
        where: { monitorId: id, at: { gte: since, lte: now } },
        orderBy: { at: 'asc' },
      }),
    ]);
    return {
      range,
      bucketSec,
      points: points.map((p) => ({ ...p, at: p.at.toISOString() })),
      events: events.map((e) => ({ at: e.at.toISOString(), from: e.fromStatus, to: e.toStatus })),
    };
  });

  app.get('/api/monitors/:id/results', staff, async (request): Promise<CheckResultListResponse> => {
    const { id } = idParamsSchema.parse(request.params);
    await monitorOr404(id);
    const rows = await prisma.checkResult.findMany({
      where: { monitorId: id },
      orderBy: { checkedAt: 'desc' },
      take: RESULTS_SHOWN,
      select: { id: true, checkedAt: true, ok: true, latencyMs: true, message: true },
    });
    return {
      results: rows.map((r) => ({
        ...r,
        id: r.id.toString(),
        checkedAt: r.checkedAt.toISOString(),
      })),
    };
  });
}
