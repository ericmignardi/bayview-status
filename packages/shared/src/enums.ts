import { z } from 'zod';

// Mirrors the Prisma enums in packages/db/prisma/schema.prisma, so the web app can use
// them without importing Prisma. packages/db/test/enums.test.ts fails if they drift.

export const roleSchema = z.enum(['ADMIN', 'TECHNICIAN']);
export type Role = z.infer<typeof roleSchema>;

export const monitorTypeSchema = z.enum(['HTTP', 'TCP', 'DNS', 'LDAP', 'PING', 'SIMULATED']);
export type MonitorType = z.infer<typeof monitorTypeSchema>;

export const monitorStatusSchema = z.enum(['PENDING', 'UP', 'DOWN', 'PAUSED']);
export type MonitorStatus = z.infer<typeof monitorStatusSchema>;

export const incidentStatusSchema = z.enum([
  'INVESTIGATING',
  'IDENTIFIED',
  'MONITORING',
  'RESOLVED',
]);
export type IncidentStatus = z.infer<typeof incidentStatusSchema>;

export const incidentImpactSchema = z.enum(['MINOR', 'MAJOR']);
export type IncidentImpact = z.infer<typeof incidentImpactSchema>;

export const incidentSourceSchema = z.enum(['AUTO', 'MANUAL']);
export type IncidentSource = z.infer<typeof incidentSourceSchema>;

export const notificationChannelTypeSchema = z.enum(['DISCORD']);
export type NotificationChannelType = z.infer<typeof notificationChannelTypeSchema>;

export const notificationEventSchema = z.enum(['OPENED', 'UPDATED', 'RESOLVED', 'TEST']);
export type NotificationEvent = z.infer<typeof notificationEventSchema>;
