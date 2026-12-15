import { z } from 'zod';
import { pageInfoSchema, pageQuerySchema } from './api.js';
import {
  incidentImpactSchema,
  incidentSourceSchema,
  incidentStatusSchema,
  type IncidentStatus,
} from './enums.js';

// Incidents (US-09 to US-15). Staff only: these contain internal notes and root causes.
// The public status page (Phase 5) gets its own, filtered shapes.

export const INCIDENT_LIMITS = {
  title: 120,
  message: 2000,
  rootCauseMin: 20,
  services: 50,
} as const;

/** Statuses a person can choose when posting an update; RESOLVED goes through resolve. */
export const incidentUpdateStatusSchema = z.enum(['INVESTIGATING', 'IDENTIFIED', 'MONITORING']);
export type IncidentUpdateStatus = z.infer<typeof incidentUpdateStatusSchema>;

/** Every status except RESOLVED counts as open. */
export const OPEN_INCIDENT_STATUSES = [
  'INVESTIGATING',
  'IDENTIFIED',
  'MONITORING',
] as const satisfies readonly IncidentStatus[];

const messageSchema = z
  .string()
  .trim()
  .min(1, { message: 'Enter a message' })
  .max(INCIDENT_LIMITS.message, {
    message: `Use ${INCIDENT_LIMITS.message.toLocaleString('en-CA')} characters or fewer`,
  });

/** GET /api/incidents?state=open|resolved&page=&pageSize= */
export const incidentListQuerySchema = pageQuerySchema.extend({
  state: z.enum(['open', 'resolved']).default('open'),
});
export type IncidentListQuery = z.infer<typeof incidentListQuerySchema>;

/** POST /api/incidents: a manual incident (US-15). */
export const createIncidentRequestSchema = z.object({
  serviceIds: z
    .array(z.uuid({ message: 'Invalid service' }))
    .min(1, { message: 'Choose at least one service' })
    .max(INCIDENT_LIMITS.services)
    .refine((ids) => new Set(ids).size === ids.length, { message: 'Choose each service once' }),
  title: z
    .string()
    .trim()
    .min(1, { message: 'Enter a title' })
    .max(INCIDENT_LIMITS.title, { message: `Use ${INCIDENT_LIMITS.title} characters or fewer` }),
  impact: incidentImpactSchema,
  /** The first public update. */
  message: messageSchema,
});
export type CreateIncidentRequest = z.infer<typeof createIncidentRequestSchema>;

/**
 * POST /api/incidents/:id/updates (US-12). `status` omitted = keep the current status.
 * On a resolved incident only internal notes without a status are accepted (US-14).
 */
export const postIncidentUpdateRequestSchema = z.object({
  message: messageSchema,
  status: incidentUpdateStatusSchema.optional(),
  isPublic: z.boolean().default(true),
});
export type PostIncidentUpdateRequest = z.input<typeof postIncidentUpdateRequestSchema>;

/** POST /api/incidents/:id/resolve (US-14). */
export const resolveIncidentRequestSchema = z.object({
  rootCause: z
    .string()
    .trim()
    .min(INCIDENT_LIMITS.rootCauseMin, {
      message: `Write at least ${INCIDENT_LIMITS.rootCauseMin} characters`,
    })
    .max(INCIDENT_LIMITS.message, {
      message: `Use ${INCIDENT_LIMITS.message.toLocaleString('en-CA')} characters or fewer`,
    }),
  /** Optional public closing message; blank means none. */
  publicMessage: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    messageSchema.optional(),
  ),
});
export type ResolveIncidentRequest = z.input<typeof resolveIncidentRequestSchema>;

const refSchema = z.object({ id: z.uuid(), name: z.string() });

export const incidentSummaryDtoSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  status: incidentStatusSchema,
  impact: incidentImpactSchema,
  source: incidentSourceSchema,
  startedAt: z.iso.datetime(),
  acknowledgedAt: z.iso.datetime().nullable(),
  acknowledgedBy: refSchema.nullable(),
  resolvedAt: z.iso.datetime().nullable(),
  services: z.array(refSchema),
  /** Time to acknowledge (US-11); null until acknowledged. */
  mttaMs: z.number().int().nonnegative().nullable(),
  /** Time to resolve (US-14); null until resolved. */
  mttrMs: z.number().int().nonnegative().nullable(),
});
export type IncidentSummaryDto = z.infer<typeof incidentSummaryDtoSchema>;

export const incidentUpdateDtoSchema = z.object({
  id: z.uuid(),
  status: incidentStatusSchema,
  message: z.string(),
  isPublic: z.boolean(),
  /** null = written by the system. */
  author: refSchema.nullable(),
  createdAt: z.iso.datetime(),
});
export type IncidentUpdateDto = z.infer<typeof incidentUpdateDtoSchema>;

export const incidentDetailDtoSchema = incidentSummaryDtoSchema.extend({
  rootCause: z.string().nullable(),
  createdBy: refSchema.nullable(),
  /** Oldest first. */
  updates: z.array(incidentUpdateDtoSchema),
});
export type IncidentDetailDto = z.infer<typeof incidentDetailDtoSchema>;

/** GET /api/incidents: open ones unacknowledged first, then newest; resolved ones newest first. */
export const incidentListResponseSchema = pageInfoSchema.extend({
  incidents: z.array(incidentSummaryDtoSchema),
  counts: z.object({ open: z.number().int(), resolved: z.number().int() }),
});
export type IncidentListResponse = z.infer<typeof incidentListResponseSchema>;

/** GET /api/incidents/:id and every incident action's response. */
export const incidentResponseSchema = z.object({ incident: incidentDetailDtoSchema });
export type IncidentResponse = z.infer<typeof incidentResponseSchema>;
