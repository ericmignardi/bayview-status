import {
  addDays,
  combineDayCounts,
  dayRange,
  localDay,
  mergeDayCounts,
  overallStatus,
  serviceStatus,
  uptimeBar,
  type DayCounts,
} from '@bayview/core';
import type { PrismaClient } from '@bayview/db';
import {
  INCIDENT_HISTORY_DAYS,
  UPTIME_BAR_DAYS,
  UPTIME_BAR_DAYS_PHONE,
  publicStatusResponseSchema,
  type PublicStatusResponse,
} from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import {
  publicIncidentSummarySelect,
  publicIncidentWhere,
  toPublicIncidentSummary,
} from '../../lib/publicDto.js';
import { latestRollupDay, rawDayCounts, rollupDayCounts } from '../../lib/stats.js';

const DAY_MS = 86_400_000;

export interface PublicStatusRouteOptions {
  prisma: PrismaClient;
  /** Bayview's time zone (TZ): bars and incident history use its calendar days. */
  timeZone: string;
  /** Swappable for tests. */
  now?: () => Date;
}

/**
 * GET /api/public/status (US-16). No sign-in. Only public services, and only the fields in
 * the public schema: no monitors, hosts, IPs or check messages. Fast enough to poll every
 * 30 s: older days come from DailyUptime rollups, and raw results are only read for days
 * the retention job hasn't rolled up yet (normally just today).
 */
export function publicStatusRoutes(app: FastifyInstance, opts: PublicStatusRouteOptions): void {
  const { prisma, timeZone } = opts;
  const clock = opts.now ?? (() => new Date());

  app.get('/api/public/status', async (): Promise<PublicStatusResponse> => {
    const now = clock();
    const today = localDay(now, timeZone);
    const firstBarDay = addDays(today, -(UPTIME_BAR_DAYS - 1));
    const historyDays = dayRange(today, INCIDENT_HISTORY_DAYS).reverse(); // today first

    const groups = await prisma.serviceGroup.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: {
        name: true,
        services: {
          where: { isPublic: true },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          select: {
            name: true,
            description: true,
            monitors: { select: { id: true, enabled: true, status: true } },
          },
        },
      },
    });
    const monitorIds = groups.flatMap((g) =>
      g.services.flatMap((s) => s.monitors.map((m) => m.id)),
    );

    const latestRollup = await latestRollupDay(prisma, monitorIds);
    const rawFrom =
      latestRollup && latestRollup >= firstBarDay ? addDays(latestRollup, 1) : firstBarDay;

    const [rollups, raw, active, recent] = await Promise.all([
      rollupDayCounts(prisma, monitorIds, firstBarDay),
      rawDayCounts(prisma, monitorIds, rawFrom, timeZone),
      prisma.incident.findMany({
        where: { ...publicIncidentWhere, status: { not: 'RESOLVED' } },
        orderBy: { startedAt: 'asc' },
        select: publicIncidentSummarySelect,
      }),
      // A day's margin either side of the local-day window; trimmed exactly below.
      prisma.incident.findMany({
        where: {
          ...publicIncidentWhere,
          startedAt: { gte: new Date(now.getTime() - (INCIDENT_HISTORY_DAYS + 1) * DAY_MS) },
        },
        orderBy: { startedAt: 'desc' },
        select: publicIncidentSummarySelect,
      }),
    ]);

    const byMonitor = (rows: (DayCounts & { monitorId: string })[]) => {
      const map = new Map<string, DayCounts[]>();
      for (const r of rows) map.set(r.monitorId, [...(map.get(r.monitorId) ?? []), r]);
      return map;
    };
    const rollupsByMonitor = byMonitor(rollups);
    const rawByMonitor = byMonitor(raw);

    const publicGroups = groups
      .filter((g) => g.services.length > 0)
      .map((g) => ({
        name: g.name,
        services: g.services.map((s) => {
          // Per monitor, a day's raw counts replace its rollup; then the monitors are added up.
          const counts = combineDayCounts(
            s.monitors.map((m) =>
              mergeDayCounts(rollupsByMonitor.get(m.id) ?? [], rawByMonitor.get(m.id) ?? []),
            ),
          );
          const bar = uptimeBar(counts, today, UPTIME_BAR_DAYS);
          return {
            name: s.name,
            description: s.description,
            // Disabled monitors aren't checked, so they don't count (same rule as the dashboard).
            status: serviceStatus(s.monitors.filter((m) => m.enabled).map((m) => m.status)),
            uptime90d: bar.uptime,
            uptime30d: uptimeBar(counts, today, UPTIME_BAR_DAYS_PHONE).uptime,
            days: bar.days,
          };
        }),
      }));

    const oldestHistoryDay = historyDays[historyDays.length - 1] ?? today;
    const body: PublicStatusResponse = {
      generatedAt: now.toISOString(),
      overall: overallStatus(
        publicGroups.flatMap((g) => g.services.map((s) => s.status)),
        active,
      ),
      activeIncidents: active.map(toPublicIncidentSummary),
      groups: publicGroups,
      historyDays,
      recentIncidents: recent
        .filter((i) => localDay(i.startedAt, timeZone) >= oldestHistoryDay)
        .map(toPublicIncidentSummary),
    };
    // Strict parse: a field that isn't on the public allowlist fails here instead of leaking.
    return publicStatusResponseSchema.parse(body);
  });
}
