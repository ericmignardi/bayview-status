import {
  acknowledgeIncident,
  createManualIncident,
  postIncidentUpdate,
  resolveIncident,
  type IncidentChange,
  type NotificationDispatcher,
  type Prisma,
  type PrismaClient,
} from '@bayview/db';
import {
  OPEN_INCIDENT_STATUSES,
  createIncidentRequestSchema,
  idParamsSchema,
  incidentListQuerySchema,
  postIncidentUpdateRequestSchema,
  resolveIncidentRequestSchema,
  type IncidentListResponse,
  type IncidentResponse,
} from '@bayview/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { writeAudit } from '../../lib/audit.js';
import {
  incidentDetailSelect,
  incidentSummarySelect,
  toIncidentDetail,
  toIncidentSummary,
} from '../../lib/incidentDto.js';
import { requireAuth } from '../../plugins/auth.js';
import { notFound, unauthenticated } from '../../plugins/errors.js';

export interface IncidentRouteOptions {
  prisma: PrismaClient;
  dispatcher: Pick<NotificationDispatcher, 'send'>;
  /** Swappable for tests. */
  now?: () => Date;
}

const openWhere = {
  status: { in: [...OPEN_INCIDENT_STATUSES] },
} satisfies Prisma.IncidentWhereInput;
const resolvedWhere = { status: 'RESOLVED' } satisfies Prisma.IncidentWhereInput;

function userIdOf(request: FastifyRequest): string {
  if (!request.user) throw unauthenticated(); // requireAuth runs first; this narrows the type
  return request.user.id;
}

/**
 * US-11 to US-15: the incident workflow for any signed-in staff member (technicians are the
 * primary users). Every action runs in one transaction with its audit row, and Discord alerts
 * go out only after that transaction commits.
 */
export function incidentRoutes(app: FastifyInstance, opts: IncidentRouteOptions): void {
  const { prisma, dispatcher } = opts;
  const clock = opts.now ?? (() => new Date());
  const staff = { preHandler: requireAuth };

  async function detail(id: string): Promise<IncidentResponse> {
    const row = await prisma.incident.findUnique({ where: { id }, select: incidentDetailSelect });
    if (!row) throw notFound('Incident not found');
    return { incident: toIncidentDetail(row) };
  }

  /** Runs an incident action and its audit row atomically, then sends alerts. */
  async function act(
    run: (tx: Prisma.TransactionClient) => Promise<IncidentChange>,
  ): Promise<IncidentResponse> {
    const change = await prisma.$transaction(run);
    dispatcher.send(change.alerts); // background; failures are logged, never thrown
    return detail(change.incidentId);
  }

  app.get('/api/incidents', staff, async (request): Promise<IncidentListResponse> => {
    const { state, page, pageSize } = incidentListQuerySchema.parse(request.query);
    const where = state === 'open' ? openWhere : resolvedWhere;
    const orderBy: Prisma.IncidentOrderByWithRelationInput[] =
      state === 'open'
        ? // Unacknowledged first (they need someone), then newest.
          [{ acknowledgedAt: { sort: 'desc', nulls: 'first' } }, { startedAt: 'desc' }]
        : [{ resolvedAt: 'desc' }];
    const [rows, open, resolved] = await Promise.all([
      prisma.incident.findMany({
        where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: incidentSummarySelect,
      }),
      prisma.incident.count({ where: openWhere }),
      prisma.incident.count({ where: resolvedWhere }),
    ]);
    return {
      page,
      pageSize,
      total: state === 'open' ? open : resolved,
      counts: { open, resolved },
      incidents: rows.map(toIncidentSummary),
    };
  });

  app.get('/api/incidents/:id', staff, async (request): Promise<IncidentResponse> => {
    const { id } = idParamsSchema.parse(request.params);
    return detail(id);
  });

  app.post('/api/incidents', staff, async (request, reply): Promise<IncidentResponse> => {
    const input = createIncidentRequestSchema.parse(request.body);
    const userId = userIdOf(request);
    const response = await act(async (tx) => {
      const change = await createManualIncident(tx, { ...input, userId, at: clock() });
      await writeAudit(tx, request, {
        action: 'incident.created',
        entityType: 'incident',
        entityId: change.incidentId,
        details: { title: input.title, impact: input.impact, serviceIds: input.serviceIds },
      });
      return change;
    });
    void reply.status(201);
    return response;
  });

  app.post('/api/incidents/:id/acknowledge', staff, async (request): Promise<IncidentResponse> => {
    const { id } = idParamsSchema.parse(request.params);
    const userId = userIdOf(request);
    return act(async (tx) => {
      const change = await acknowledgeIncident(tx, { incidentId: id, userId, at: clock() });
      await writeAudit(tx, request, {
        action: 'incident.acknowledged',
        entityType: 'incident',
        entityId: id,
      });
      return change;
    });
  });

  app.post(
    '/api/incidents/:id/updates',
    staff,
    async (request, reply): Promise<IncidentResponse> => {
      const { id } = idParamsSchema.parse(request.params);
      const input = postIncidentUpdateRequestSchema.parse(request.body);
      const userId = userIdOf(request);
      const response = await act(async (tx) => {
        const change = await postIncidentUpdate(tx, {
          incidentId: id,
          userId,
          request: input,
          at: clock(),
        });
        await writeAudit(tx, request, {
          action: 'incident.updated',
          entityType: 'incident',
          entityId: id,
          // The message can be long; the audit log records what kind of update it was.
          details: {
            isPublic: input.isPublic,
            status: change.newStatus,
            statusChanged: change.statusChanged,
          },
        });
        return change;
      });
      void reply.status(201);
      return response;
    },
  );

  app.post('/api/incidents/:id/resolve', staff, async (request): Promise<IncidentResponse> => {
    const { id } = idParamsSchema.parse(request.params);
    const input = resolveIncidentRequestSchema.parse(request.body);
    const userId = userIdOf(request);
    return act(async (tx) => {
      const change = await resolveIncident(tx, {
        incidentId: id,
        userId,
        rootCause: input.rootCause,
        publicMessage: input.publicMessage,
        at: clock(),
      });
      await writeAudit(tx, request, {
        action: 'incident.resolved',
        entityType: 'incident',
        entityId: id,
        details: { publicMessage: Boolean(input.publicMessage) },
      });
      return change;
    });
  });
}
