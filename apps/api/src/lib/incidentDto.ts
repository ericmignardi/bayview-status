import { timeToAcknowledgeMs, timeToResolveMs } from '@bayview/core';
import type { Prisma } from '@bayview/db';
import type { IncidentDetailDto, IncidentSummaryDto } from '@bayview/shared';

// Incidents as staff see them. Staff only: includes internal updates and the root cause.
// (Phase 5's public status page uses its own, filtered shapes.)

const ref = { select: { id: true, name: true } } as const;

export const incidentSummarySelect = {
  id: true,
  title: true,
  status: true,
  impact: true,
  source: true,
  startedAt: true,
  acknowledgedAt: true,
  acknowledgedBy: ref,
  resolvedAt: true,
  services: { select: { service: ref }, orderBy: { service: { name: 'asc' } } },
} as const satisfies Prisma.IncidentSelect;

export const incidentDetailSelect = {
  ...incidentSummarySelect,
  rootCause: true,
  createdBy: ref,
  updates: {
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      status: true,
      message: true,
      isPublic: true,
      createdAt: true,
      author: ref,
    },
  },
} as const satisfies Prisma.IncidentSelect;

type SummaryRow = Prisma.IncidentGetPayload<{ select: typeof incidentSummarySelect }>;
type DetailRow = Prisma.IncidentGetPayload<{ select: typeof incidentDetailSelect }>;

export function toIncidentSummary(row: SummaryRow): IncidentSummaryDto {
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    impact: row.impact,
    source: row.source,
    startedAt: row.startedAt.toISOString(),
    acknowledgedAt: row.acknowledgedAt?.toISOString() ?? null,
    acknowledgedBy: row.acknowledgedBy,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    services: row.services.map((s) => s.service),
    mttaMs: timeToAcknowledgeMs(row),
    mttrMs: timeToResolveMs(row),
  };
}

export function toIncidentDetail(row: DetailRow): IncidentDetailDto {
  return {
    ...toIncidentSummary(row),
    rootCause: row.rootCause,
    createdBy: row.createdBy,
    updates: row.updates.map((u) => ({
      id: u.id,
      status: u.status,
      message: u.message,
      isPublic: u.isPublic,
      author: u.author,
      createdAt: u.createdAt.toISOString(),
    })),
  };
}
