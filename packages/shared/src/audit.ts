import { z } from 'zod';
import { pageInfoSchema, pageQuerySchema } from './api.js';

/** Every action the audit log records. New phases add to this list. */
export const auditActionSchema = z.enum([
  'auth.sign_in',
  'auth.sign_in_failed',
  'auth.sign_out',
  'user.created',
  'user.enabled',
  'user.disabled',
  'user.password_reset',
  'service_group.created',
  'service_group.updated',
  'service_group.deleted',
  'service_group.reordered',
  'service.created',
  'service.updated',
  'service.deleted',
  'service.reordered',
  'monitor.created',
  'monitor.updated',
  'monitor.paused',
  'monitor.resumed',
  'monitor.deleted',
  'incident.created',
  'incident.acknowledged',
  'incident.updated',
  'incident.resolved',
  'notification_channel.created',
  'notification_channel.updated',
  'notification_channel.deleted',
  'notification_channel.tested',
  'demo.outage_started',
  'demo.outage_ended',
]);
export type AuditAction = z.infer<typeof auditActionSchema>;

export const auditEntityTypeSchema = z.enum([
  'user',
  'session',
  'service_group',
  'service',
  'monitor',
  'incident',
  'notification_channel',
]);
export type AuditEntityType = z.infer<typeof auditEntityTypeSchema>;

/** GET /api/audit?userId=&action=&page=&pageSize= (newest first). */
export const auditQuerySchema = pageQuerySchema.extend({
  userId: z.uuid().optional(),
  action: auditActionSchema.optional(),
});
export type AuditQuery = z.infer<typeof auditQuerySchema>;

export const auditEntryDtoSchema = z.object({
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  details: z.record(z.string(), z.unknown()),
  ip: z.string(),
  /** null for actions without a signed-in user, or if the user was deleted. */
  user: z.object({ id: z.uuid(), name: z.string(), email: z.string() }).nullable(),
});
export type AuditEntryDto = z.infer<typeof auditEntryDtoSchema>;

export const auditListResponseSchema = pageInfoSchema.extend({
  entries: z.array(auditEntryDtoSchema),
});
export type AuditListResponse = z.infer<typeof auditListResponseSchema>;
