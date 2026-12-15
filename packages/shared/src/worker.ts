import { z } from 'zod';
import { monitorStatusSchema } from './enums.js';

// What the worker publishes for the API (Phase 3 forwards these to browsers over SSE).
// Payloads stay small and carry ids only: Postgres caps NOTIFY payloads at 8000 bytes, and
// the browser refetches anything it needs.

/** The Postgres LISTEN/NOTIFY channel. */
export const EVENTS_CHANNEL = 'bayview_events';

/** AppSetting key the worker updates every 30 s; the UI warns if it's over 2 minutes old. */
export const WORKER_HEARTBEAT_KEY = 'worker.heartbeatAt';

export const checkResultEventSchema = z.object({
  type: z.literal('check.result'),
  monitorId: z.uuid(),
  ok: z.boolean(),
  latencyMs: z.number().int().nonnegative(),
  checkedAt: z.iso.datetime(),
});
export type CheckResultEvent = z.infer<typeof checkResultEventSchema>;

export const monitorStatusEventSchema = z.object({
  type: z.literal('monitor.status'),
  monitorId: z.uuid(),
  from: monitorStatusSchema,
  to: monitorStatusSchema,
  at: z.iso.datetime(),
});
export type MonitorStatusEvent = z.infer<typeof monitorStatusEventSchema>;

/**
 * Sent by the API (not the worker) after a staff member changes monitors, services or
 * groups, so every open dashboard refetches. Carries no details: the browser asks again.
 */
export const configChangedEventSchema = z.object({
  type: z.literal('config.changed'),
  entity: z.enum(['monitor', 'service', 'service_group']),
  id: z.uuid().nullable(),
});
export type ConfigChangedEvent = z.infer<typeof configChangedEventSchema>;

/**
 * An incident was opened, changed (update, ack, status) or resolved, by the worker or the API.
 * Browsers refetch the incident list, the incident and the dashboard's pinned strip.
 */
export const incidentChangedEventSchema = z.object({
  type: z.literal('incident.changed'),
  incidentId: z.uuid(),
});
export type IncidentChangedEvent = z.infer<typeof incidentChangedEventSchema>;

/** Everything sent on EVENTS_CHANNEL (and forwarded to staff browsers over SSE). */
export const workerEventSchema = z.discriminatedUnion('type', [
  checkResultEventSchema,
  monitorStatusEventSchema,
  configChangedEventSchema,
  incidentChangedEventSchema,
]);
export type WorkerEvent = z.infer<typeof workerEventSchema>;

export const heartbeatValueSchema = z.object({ at: z.iso.datetime() });
export type HeartbeatValue = z.infer<typeof heartbeatValueSchema>;

/** AppSetting key the retention job writes after each run (US-20). */
export const RETENTION_LAST_RUN_KEY = 'retention.lastRunAt';

/** What the last retention run did; also lets the worker catch up on a missed run. */
export const retentionRunValueSchema = z.object({
  at: z.iso.datetime(),
  /** Raw results from this local day onward are kept ("YYYY-MM-DD"). */
  cutoffDay: z.string(),
  /** Monitor-days written to DailyUptime. */
  rolledUpDays: z.number().int().nonnegative(),
  /** CheckResult rows deleted. */
  purgedResults: z.number().int().nonnegative(),
});
export type RetentionRunValue = z.infer<typeof retentionRunValueSchema>;
