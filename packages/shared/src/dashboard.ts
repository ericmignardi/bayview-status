import { z } from 'zod';
import { monitorStatusSchema, monitorTypeSchema, serviceStatusSchema } from './enums.js';
import { incidentSummaryDtoSchema } from './incidents.js';
// Read models for the live dashboard (US-05) and monitor detail (US-06). Staff only: these
// contain monitor names and error messages, which public pages never show.

/** The UI shows "Checker offline" when the worker heartbeat is older than this (US-05). */
export const CHECKER_OFFLINE_AFTER_MS = 2 * 60_000;

/** Uptime as a percentage with up to 2 decimals, or null when there were no checks. */
const uptimeSchema = z.number().min(0).max(100).nullable();

export const dashboardMonitorSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  type: monitorTypeSchema,
  /** What it checks, e.g. `dc01:636` (see describeTarget). */
  target: z.string(),
  status: monitorStatusSchema,
  enabled: z.boolean(),
  lastCheckedAt: z.iso.datetime().nullable(),
  /** Latency of the most recent check. */
  lastLatencyMs: z.number().int().nullable(),
  uptime24h: uptimeSchema,
  /**
   * Average latency of successful checks per hour for the last 24 h, oldest first (24 values);
   * null = no successful checks that hour.
   */
  sparkline: z.array(z.number().int().nullable()),
});
export type DashboardMonitor = z.infer<typeof dashboardMonitorSchema>;

export const dashboardServiceSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  isPublic: z.boolean(),
  status: serviceStatusSchema,
  monitors: z.array(dashboardMonitorSchema),
});
export type DashboardService = z.infer<typeof dashboardServiceSchema>;

export const dashboardGroupSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  services: z.array(dashboardServiceSchema),
});

export const checkerStateSchema = z.object({
  heartbeatAt: z.iso.datetime().nullable(),
  /** Decided on the server, so a wrong clock in the browser can't trigger it. */
  offline: z.boolean(),
});
export type CheckerState = z.infer<typeof checkerStateSchema>;

/** GET /api/dashboard */
export const dashboardResponseSchema = z.object({
  groups: z.array(dashboardGroupSchema),
  checker: checkerStateSchema,
  /** Open, unacknowledged incidents, pinned at the top (US-05, US-11); oldest first. */
  pinnedIncidents: z.array(incidentSummaryDtoSchema),
  generatedAt: z.iso.datetime(),
});
export type DashboardResponse = z.infer<typeof dashboardResponseSchema>;

/** ok > 30 days, warning ≤ 30, critical ≤ 7, expired < 0 (US-06). */
export const certLevelSchema = z.enum(['ok', 'warning', 'critical', 'expired']);
export type CertLevel = z.infer<typeof certLevelSchema>;

/** GET /api/monitors/:id/stats */
export const monitorStatsResponseSchema = z.object({
  uptime: z.object({ h24: uptimeSchema, d7: uptimeSchema, d30: uptimeSchema }),
  /** From the latest check that saw a certificate (HTTPS, LDAPS); null otherwise. */
  cert: z
    .object({
      validTo: z.iso.datetime(),
      daysRemaining: z.number().int(),
      level: certLevelSchema,
      subject: z.string().nullable(),
      issuer: z.string().nullable(),
    })
    .nullable(),
});
export type MonitorStatsResponse = z.infer<typeof monitorStatsResponseSchema>;

export const latencyRangeSchema = z.enum(['24h', '7d']);
export type LatencyRange = z.infer<typeof latencyRangeSchema>;
export const latencyQuerySchema = z.object({ range: latencyRangeSchema.default('24h') });

/** GET /api/monitors/:id/latency?range=24h|7d */
export const latencySeriesResponseSchema = z.object({
  range: latencyRangeSchema,
  bucketSec: z.number().int().positive(),
  /** Only buckets that had checks, oldest first. */
  points: z.array(
    z.object({
      at: z.iso.datetime(),
      /** Average over successful checks only; null when every check in the bucket failed. */
      avgLatencyMs: z.number().int().nullable(),
      checks: z.number().int(),
      failures: z.number().int(),
    }),
  ),
  /** Status changes in the range, drawn as markers on the chart. */
  events: z.array(
    z.object({ at: z.iso.datetime(), from: monitorStatusSchema, to: monitorStatusSchema }),
  ),
});
export type LatencySeriesResponse = z.infer<typeof latencySeriesResponseSchema>;

export const checkResultDtoSchema = z.object({
  /** BIGSERIAL, sent as a string so it survives JSON. */
  id: z.string(),
  checkedAt: z.iso.datetime(),
  ok: z.boolean(),
  latencyMs: z.number().int(),
  message: z.string(),
});
export type CheckResultDto = z.infer<typeof checkResultDtoSchema>;

/** GET /api/monitors/:id/results: the last 50, newest first. */
export const checkResultListResponseSchema = z.object({ results: z.array(checkResultDtoSchema) });
export type CheckResultListResponse = z.infer<typeof checkResultListResponseSchema>;
