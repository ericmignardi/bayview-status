import type { Prisma } from '@bayview/db';
import type {
  PublicIncidentDetail,
  PublicIncidentSummary,
  PublicIncidentUpdate,
} from '@bayview/shared';

// Incidents as the public status page sees them (US-16, US-17). The selects below are the
// first line of defence: they never load what mustn't be shown, so it can't slip into a
// response by accident. Left out on purpose:
// - internal updates, and who wrote any update (staff names)
// - the root cause, the source (AUTO/MANUAL), who acknowledged or opened it
// - services that aren't public, and everything about monitors (names, hosts, errors)
// The second line of defence is the strict response schema in @bayview/shared.

/** Only incidents that affect at least one public service are ever shown. */
export const publicIncidentWhere = {
  services: { some: { service: { isPublic: true } } },
} as const satisfies Prisma.IncidentWhereInput;

const publicUpdateSelect = {
  where: { isPublic: true },
  orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  select: { status: true, message: true, createdAt: true },
} as const satisfies Prisma.IncidentUpdateFindManyArgs;

const baseSelect = {
  id: true,
  title: true,
  status: true,
  impact: true,
  startedAt: true,
  resolvedAt: true,
  services: {
    where: { service: { isPublic: true } },
    orderBy: { service: { name: 'asc' } },
    select: { service: { select: { name: true } } },
  },
} as const satisfies Prisma.IncidentSelect;

export const publicIncidentSummarySelect = {
  ...baseSelect,
  updates: { ...publicUpdateSelect, take: 1 },
} as const satisfies Prisma.IncidentSelect;

export const publicIncidentDetailSelect = {
  ...baseSelect,
  updates: publicUpdateSelect,
} as const satisfies Prisma.IncidentSelect;

type BaseRow = Prisma.IncidentGetPayload<{ select: typeof baseSelect }>;
type SummaryRow = Prisma.IncidentGetPayload<{ select: typeof publicIncidentSummarySelect }>;
type DetailRow = Prisma.IncidentGetPayload<{ select: typeof publicIncidentDetailSelect }>;
type UpdateRow = DetailRow['updates'][number];

function toBase(row: BaseRow) {
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    impact: row.impact,
    startedAt: row.startedAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    services: row.services.map((s) => s.service.name),
  };
}

function toUpdate(u: UpdateRow): PublicIncidentUpdate {
  return { status: u.status, message: u.message, createdAt: u.createdAt.toISOString() };
}

export function toPublicIncidentSummary(row: SummaryRow): PublicIncidentSummary {
  const latest = row.updates[0];
  return { ...toBase(row), latestUpdate: latest ? toUpdate(latest) : null };
}

/** Updates newest first (US-17). */
export function toPublicIncidentDetail(row: DetailRow): PublicIncidentDetail {
  return { ...toBase(row), updates: row.updates.map(toUpdate) };
}
