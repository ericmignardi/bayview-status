import {
  incidentImpactSchema,
  incidentSourceSchema,
  incidentStatusSchema,
  monitorStatusSchema,
  monitorTypeSchema,
  notificationChannelTypeSchema,
  notificationEventSchema,
  roleSchema,
} from '@bayview/shared';
import { describe, expect, it } from 'vitest';
import {
  IncidentImpact,
  IncidentSource,
  IncidentStatus,
  MonitorStatus,
  MonitorType,
  NotificationChannelType,
  NotificationEvent,
  Role,
} from '../src/index.js';

// The web app uses the Zod enums from @bayview/shared; the database uses Prisma's.
// If someone edits one and not the other, this test fails.
describe('shared Zod enums match the Prisma schema', () => {
  const pairs = [
    ['Role', Role, roleSchema.options],
    ['MonitorType', MonitorType, monitorTypeSchema.options],
    ['MonitorStatus', MonitorStatus, monitorStatusSchema.options],
    ['IncidentStatus', IncidentStatus, incidentStatusSchema.options],
    ['IncidentImpact', IncidentImpact, incidentImpactSchema.options],
    ['IncidentSource', IncidentSource, incidentSourceSchema.options],
    ['NotificationChannelType', NotificationChannelType, notificationChannelTypeSchema.options],
    ['NotificationEvent', NotificationEvent, notificationEventSchema.options],
  ] as const;

  it.each(pairs)('%s', (_name, prismaEnum, zodOptions) => {
    expect([...zodOptions]).toEqual(Object.values(prismaEnum));
  });
});
