import { Prisma, type PrismaClient } from '@bayview/db';
import {
  idParamsSchema,
  reorderRequestSchema,
  serviceGroupRequestSchema,
  serviceRequestSchema,
  type ServiceDto,
  type ServiceGroupDto,
  type ServiceListResponse,
} from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import { writeAudit } from '../../lib/audit.js';
import { publishEvent } from '../../lib/publish.js';
import { requireAuth, requireRole } from '../../plugins/auth.js';
import { ApiError, notFound } from '../../plugins/errors.js';

type ServiceRow = Prisma.ServiceGetPayload<{ include: { _count: { select: { monitors: true } } } }>;

function toServiceDto(s: ServiceRow): ServiceDto {
  return {
    id: s.id,
    groupId: s.groupId,
    name: s.name,
    description: s.description,
    isPublic: s.isPublic,
    sortOrder: s.sortOrder,
    monitorCount: s._count.monitors,
  };
}

const withMonitorCount = { _count: { select: { monitors: true } } } as const;

/** Turns a unique-name violation into a 409 shown next to the name field. */
function rethrowDuplicateName(err: unknown, what: 'group' | 'service'): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    const message = `A ${what} with this name already exists`;
    throw new ApiError(409, 'CONFLICT', `${message}.`, { name: [message] });
  }
  throw err;
}

/** The new order must name every item in the list exactly once. */
function assertSameIds(current: string[], requested: string[]): void {
  const sorted = (ids: string[]) => [...ids].sort().join(',');
  if (sorted(current) !== sorted(requested)) {
    throw new ApiError(409, 'CONFLICT', 'The list changed. Reload and try again.');
  }
}

/** US-18: groups and services. Staff can read; only admins can change them. */
export function serviceRoutes(app: FastifyInstance, opts: { prisma: PrismaClient }): void {
  const { prisma } = opts;
  const adminOnly = { preHandler: requireRole('ADMIN') };
  const changed = (entity: 'service' | 'service_group', id: string | null) =>
    publishEvent(prisma, { type: 'config.changed', entity, id });

  async function serviceOr404(id: string): Promise<ServiceRow> {
    const service = await prisma.service.findUnique({ where: { id }, include: withMonitorCount });
    if (!service) throw notFound('Service not found');
    return service;
  }

  async function groupOr404(id: string) {
    const group = await prisma.serviceGroup.findUnique({ where: { id } });
    if (!group) throw notFound('Group not found');
    return group;
  }

  async function nextSortOrder(groupId: string): Promise<number> {
    const { _max } = await prisma.service.aggregate({
      where: { groupId },
      _max: { sortOrder: true },
    });
    return (_max.sortOrder ?? -1) + 1;
  }

  app.get('/api/services', { preHandler: requireAuth }, async (): Promise<ServiceListResponse> => {
    const groups = await prisma.serviceGroup.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        services: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], include: withMonitorCount },
      },
    });
    return {
      groups: groups.map((g): ServiceGroupDto => ({
        id: g.id,
        name: g.name,
        sortOrder: g.sortOrder,
        services: g.services.map(toServiceDto),
      })),
    };
  });

  // ------------------------------------------------------------------ groups

  app.post('/api/service-groups', adminOnly, async (request, reply) => {
    const { name } = serviceGroupRequestSchema.parse(request.body);
    const { _max } = await prisma.serviceGroup.aggregate({ _max: { sortOrder: true } });
    const group = await prisma.serviceGroup
      .create({ data: { name, sortOrder: (_max.sortOrder ?? -1) + 1 } })
      .catch((err: unknown) => rethrowDuplicateName(err, 'group'));
    await writeAudit(prisma, request, {
      action: 'service_group.created',
      entityType: 'service_group',
      entityId: group.id,
      details: { name },
    });
    await changed('service_group', group.id);
    void reply.status(201);
    return { group: { ...group, services: [] } satisfies ServiceGroupDto };
  });

  app.put('/api/service-groups/:id', adminOnly, async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    const { name } = serviceGroupRequestSchema.parse(request.body);
    const before = await groupOr404(id);
    await prisma.serviceGroup
      .update({ where: { id }, data: { name } })
      .catch((err: unknown) => rethrowDuplicateName(err, 'group'));
    await writeAudit(prisma, request, {
      action: 'service_group.updated',
      entityType: 'service_group',
      entityId: id,
      details: { from: { name: before.name }, to: { name } },
    });
    await changed('service_group', id);
    const group = await prisma.serviceGroup.findUniqueOrThrow({
      where: { id },
      include: { services: { orderBy: { sortOrder: 'asc' }, include: withMonitorCount } },
    });
    return { group: { ...group, services: group.services.map(toServiceDto) } };
  });

  app.delete('/api/service-groups/:id', adminOnly, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const group = await groupOr404(id);
    const services = await prisma.service.count({ where: { groupId: id } });
    if (services > 0) {
      throw new ApiError(
        409,
        'CONFLICT',
        `This group still has ${services} service${services === 1 ? '' : 's'}. Move or delete them first.`,
      );
    }
    await prisma.serviceGroup.delete({ where: { id } });
    await writeAudit(prisma, request, {
      action: 'service_group.deleted',
      entityType: 'service_group',
      entityId: id,
      details: { name: group.name },
    });
    await changed('service_group', id);
    return reply.status(204).send();
  });

  app.post('/api/service-groups/reorder', adminOnly, async (request, reply) => {
    const { ids } = reorderRequestSchema.parse(request.body);
    const current = await prisma.serviceGroup.findMany({ select: { id: true } });
    assertSameIds(
      current.map((g) => g.id),
      ids,
    );
    await prisma.$transaction(
      ids.map((id, sortOrder) =>
        prisma.serviceGroup.update({ where: { id }, data: { sortOrder } }),
      ),
    );
    await writeAudit(prisma, request, {
      action: 'service_group.reordered',
      entityType: 'service_group',
      details: { ids },
    });
    await changed('service_group', null);
    return reply.status(204).send();
  });

  app.post('/api/service-groups/:id/services/reorder', adminOnly, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const { ids } = reorderRequestSchema.parse(request.body);
    await groupOr404(id);
    const current = await prisma.service.findMany({ where: { groupId: id }, select: { id: true } });
    assertSameIds(
      current.map((s) => s.id),
      ids,
    );
    await prisma.$transaction(
      ids.map((serviceId, sortOrder) =>
        prisma.service.update({ where: { id: serviceId }, data: { sortOrder } }),
      ),
    );
    await writeAudit(prisma, request, {
      action: 'service.reordered',
      entityType: 'service_group',
      entityId: id,
      details: { ids },
    });
    await changed('service', null);
    return reply.status(204).send();
  });

  // ------------------------------------------------------------------ services

  app.post('/api/services', adminOnly, async (request, reply) => {
    const input = serviceRequestSchema.parse(request.body);
    await groupOr404(input.groupId);
    const created = await prisma.service
      .create({ data: { ...input, sortOrder: await nextSortOrder(input.groupId) } })
      .catch((err: unknown) => rethrowDuplicateName(err, 'service'));
    await writeAudit(prisma, request, {
      action: 'service.created',
      entityType: 'service',
      entityId: created.id,
      details: { name: input.name, isPublic: input.isPublic },
    });
    await changed('service', created.id);
    void reply.status(201);
    return { service: toServiceDto(await serviceOr404(created.id)) };
  });

  app.put('/api/services/:id', adminOnly, async (request) => {
    const { id } = idParamsSchema.parse(request.params);
    const input = serviceRequestSchema.parse(request.body);
    const before = await serviceOr404(id);
    const movedGroup = input.groupId !== before.groupId;
    if (movedGroup) await groupOr404(input.groupId);
    await prisma.service
      .update({
        where: { id },
        data: {
          ...input,
          // A service moved to another group goes to the end of that group.
          ...(movedGroup ? { sortOrder: await nextSortOrder(input.groupId) } : {}),
        },
      })
      .catch((err: unknown) => rethrowDuplicateName(err, 'service'));
    await writeAudit(prisma, request, {
      action: 'service.updated',
      entityType: 'service',
      entityId: id,
      details: {
        from: {
          name: before.name,
          groupId: before.groupId,
          description: before.description,
          isPublic: before.isPublic,
        },
        to: input,
      },
    });
    await changed('service', id);
    return { service: toServiceDto(await serviceOr404(id)) };
  });

  app.delete('/api/services/:id', adminOnly, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const service = await serviceOr404(id);
    const monitors = service._count.monitors;
    if (monitors > 0) {
      // US-18: also enforced by the database (onDelete: Restrict).
      throw new ApiError(
        409,
        'CONFLICT',
        `This service still has ${monitors} monitor${monitors === 1 ? '' : 's'}. Move or delete them first.`,
      );
    }
    await prisma.service.delete({ where: { id } });
    await writeAudit(prisma, request, {
      action: 'service.deleted',
      entityType: 'service',
      entityId: id,
      details: { name: service.name },
    });
    await changed('service', id);
    return reply.status(204).send();
  });
}
