import { z } from 'zod';
import { incidentImpactSchema, incidentStatusSchema, serviceStatusSchema } from './enums.js';

// The public status page (US-16, US-17). Anyone can read these, signed in or not, so they
// use their own shapes, separate from the staff DTOs. Every object is strict and lists the
// only fields allowed out: no hosts, IPs, URLs, monitor names, check messages, staff
// names, internal updates or root causes (PRD §8). The API parses its own response with
// these schemas, so an extra field is an error, not a leak.

/** Days on the uptime bar (US-16). */
export const UPTIME_BAR_DAYS = 90;
/** Days on the bar on a phone, where 90 segments would be too thin to see or tap (design). */
export const UPTIME_BAR_DAYS_PHONE = 30;
/** Days of incident history on the status page (US-16). */
export const INCIDENT_HISTORY_DAYS = 14;
/** How often the public pages poll (US-16, US-12: "within 30 s"). */
export const PUBLIC_REFRESH_MS = 30_000;

/** A calendar day in Bayview's time zone (America/Toronto), "YYYY-MM-DD". */
export const localDaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD');

/**
 * The banner at the top of the status page. NO_DATA is the first run, before any check
 * has finished ("Status coming soon").
 */
export const overallStatusSchema = z.enum([
  'OPERATIONAL',
  'PARTIAL_OUTAGE',
  'MAJOR_OUTAGE',
  'NO_DATA',
]);
export type OverallStatus = z.infer<typeof overallStatusSchema>;

/** Colour of one day on the uptime bar: ≥ 99.5% ok, ≥ 95% degraded, below that down. */
export const uptimeLevelSchema = z.enum(['ok', 'degraded', 'down', 'none']);
export type UptimeLevel = z.infer<typeof uptimeLevelSchema>;

const percentSchema = z.number().min(0).max(100);

export const publicUptimeDaySchema = z.strictObject({
  day: localDaySchema,
  /** null = no checks that day ("No data"). */
  uptime: percentSchema.nullable(),
  level: uptimeLevelSchema,
});
export type PublicUptimeDay = z.infer<typeof publicUptimeDaySchema>;

export const publicServiceSchema = z.strictObject({
  name: z.string(),
  description: z.string(),
  status: serviceStatusSchema,
  /** Uptime over the 90 days on the bar; null if none of them had data. */
  uptime90d: percentSchema.nullable(),
  /** Uptime over the last 30 days (the phone bar); null if none of them had data. */
  uptime30d: percentSchema.nullable(),
  /** Oldest first, always UPTIME_BAR_DAYS long; the last day is today. */
  days: z.array(publicUptimeDaySchema),
});
export type PublicService = z.infer<typeof publicServiceSchema>;

export const publicGroupSchema = z.strictObject({
  name: z.string(),
  services: z.array(publicServiceSchema),
});
export type PublicGroup = z.infer<typeof publicGroupSchema>;

/** A public update. Internal updates never leave the API; nor does who wrote it. */
export const publicIncidentUpdateSchema = z.strictObject({
  status: incidentStatusSchema,
  message: z.string(),
  createdAt: z.iso.datetime(),
});
export type PublicIncidentUpdate = z.infer<typeof publicIncidentUpdateSchema>;

const publicIncidentBase = {
  id: z.uuid(),
  title: z.string(),
  status: incidentStatusSchema,
  impact: incidentImpactSchema,
  startedAt: z.iso.datetime(),
  resolvedAt: z.iso.datetime().nullable(),
  /** Names of the public services it affects (hidden services are left out). */
  services: z.array(z.string()),
};

export const publicIncidentSummarySchema = z.strictObject({
  ...publicIncidentBase,
  /** The newest public update, if any. */
  latestUpdate: publicIncidentUpdateSchema.nullable(),
});
export type PublicIncidentSummary = z.infer<typeof publicIncidentSummarySchema>;

/** GET /api/public/status */
export const publicStatusResponseSchema = z.strictObject({
  generatedAt: z.iso.datetime(),
  overall: overallStatusSchema,
  /** Open incidents, oldest first. */
  activeIncidents: z.array(publicIncidentSummarySchema),
  groups: z.array(publicGroupSchema),
  /** The last INCIDENT_HISTORY_DAYS days, today first, so the page can show quiet days too. */
  historyDays: z.array(localDaySchema),
  /** Incidents (open or resolved) that started on one of historyDays, newest first. */
  recentIncidents: z.array(publicIncidentSummarySchema),
});
export type PublicStatusResponse = z.infer<typeof publicStatusResponseSchema>;

export const publicIncidentDetailSchema = z.strictObject({
  ...publicIncidentBase,
  /** Public updates, newest first (US-17). */
  updates: z.array(publicIncidentUpdateSchema),
});
export type PublicIncidentDetail = z.infer<typeof publicIncidentDetailSchema>;

/** GET /api/public/incidents/:id */
export const publicIncidentResponseSchema = z.strictObject({
  generatedAt: z.iso.datetime(),
  incident: publicIncidentDetailSchema,
});
export type PublicIncidentResponse = z.infer<typeof publicIncidentResponseSchema>;
