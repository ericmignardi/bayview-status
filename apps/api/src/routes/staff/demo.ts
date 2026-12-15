import { serviceStatus } from '@bayview/core';
import type { Prisma, PrismaClient } from '@bayview/db';
import {
  DEMO_OUTAGES_KEY,
  demoOutagesValueSchema,
  demoServicesResponseSchema,
  idParamsSchema,
  simulatedConfigSchema,
  type DemoOutagesValue,
  type DemoService,
  type DemoServicesResponse,
} from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import { writeAudit } from '../../lib/audit.js';
import { publishEvent } from '../../lib/publish.js';
import { requireRole } from '../../plugins/auth.js';
import { ApiError, notFound } from '../../plugins/errors.js';

// Demo controls (US-21). Only registered when DEMO_MODE=true, so outside demo mode these
// paths simply don't exist (404). "Simulate outage" sets `forcedOutage` on the service's
// SIMULATED monitors; the worker reloads config every 10 s and the normal check →
// state machine → incident path does the rest. Real checks are never touched.

type Tx = Prisma.TransactionClient;

const isOpen = { status: { not: 'RESOLVED' } } as const;

async function readOutages(db: Pick<PrismaClient, 'appSetting'>): Promise<DemoOutagesValue> {
  const row = await db.appSetting.findUnique({ where: { key: DEMO_OUTAGES_KEY } });
  const parsed = demoOutagesValueSchema.safeParse(row?.value ?? {});
  return parsed.success ? parsed.data : {};
}

async function writeOutages(tx: Tx, value: DemoOutagesValue): Promise<void> {
  await tx.appSetting.upsert({
    where: { key: DEMO_OUTAGES_KEY },
    create: { key: DEMO_OUTAGES_KEY, value },
    update: { value },
  });
}

/** Sets or clears `forcedOutage` in a simulated monitor's config, keeping its other settings. */
function withForcedOutage(config: Prisma.JsonValue, forcedOutage: boolean) {
  const current = simulatedConfigSchema.safeParse(config);
  return { ...(current.success ? current.data : simulatedConfigSchema.parse({})), forcedOutage };
}

export function demoRoutes(
  app: FastifyInstance,
  opts: { prisma: PrismaClient; now?: () => Date },
): void {
  const { prisma } = opts;
  const clock = opts.now ?? (() => new Date());
  const adminOnly = { preHandler: requireRole('ADMIN') };

  app.get('/api/demo/services', adminOnly, async (): Promise<DemoServicesResponse> => {
    const [services, outages] = await Promise.all([
      prisma.service.findMany({
        orderBy: [{ group: { sortOrder: 'asc' } }, { sortOrder: 'asc' }, { name: 'asc' }],
        select: {
          id: true,
          name: true,
          group: { select: { name: true } },
          monitors: { select: { type: true, enabled: true, status: true, config: true } },
          incidents: {
            where: { incident: isOpen },
            select: { incident: { select: { id: true, title: true, status: true } } },
            take: 1,
          },
        },
      }),
      readOutages(prisma),
    ]);

    const body = services.map((s): DemoService => {
      const simulated = s.monitors.filter((m) => m.type === 'SIMULATED');
      const outageActive = simulated.some(
        (m) => simulatedConfigSchema.safeParse(m.config).data?.forcedOutage === true,
      );
      return {
        id: s.id,
        name: s.name,
        groupName: s.group.name,
        status: serviceStatus(s.monitors.filter((m) => m.enabled).map((m) => m.status)),
        simulatedMonitors: simulated.length,
        realMonitors: s.monitors.length - simulated.length,
        outageActive,
        outageStartedAt: outageActive ? (outages[s.id] ?? null) : null,
        openIncident: s.incidents[0]?.incident ?? null,
      };
    });
    return demoServicesResponseSchema.parse({ services: body });
  });

  /** Shared by start and end: flips every simulated monitor of the service. */
  async function setOutage(serviceId: string, active: boolean) {
    const service = await prisma.service.findUnique({
      where: { id: serviceId },
      select: {
        id: true,
        name: true,
        monitors: { where: { type: 'SIMULATED' }, select: { id: true, config: true } },
      },
    });
    if (!service) throw notFound('Service not found');
    if (service.monitors.length === 0) {
      throw new ApiError(
        409,
        'CONFLICT',
        "This service has no simulated monitors, so an outage can't be simulated.",
      );
    }

    await prisma.$transaction(async (tx) => {
      for (const m of service.monitors) {
        await tx.monitor.update({
          where: { id: m.id },
          data: { config: withForcedOutage(m.config, active) },
        });
      }
      const outages = await readOutages(tx);
      if (active) outages[service.id] ??= clock().toISOString();
      else delete outages[service.id];
      await writeOutages(tx, outages);
    });
    return service;
  }

  app.post('/api/demo/services/:id/outage', adminOnly, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const service = await setOutage(id, true);
    await writeAudit(prisma, request, {
      action: 'demo.outage_started',
      entityType: 'service',
      entityId: service.id,
      details: { name: service.name, monitors: service.monitors.length },
    });
    await publishEvent(prisma, { type: 'config.changed', entity: 'service', id: service.id });
    return reply.status(204).send();
  });

  app.delete('/api/demo/services/:id/outage', adminOnly, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const service = await setOutage(id, false);
    await writeAudit(prisma, request, {
      action: 'demo.outage_ended',
      entityType: 'service',
      entityId: service.id,
      details: { name: service.name, monitors: service.monitors.length },
    });
    await publishEvent(prisma, { type: 'config.changed', entity: 'service', id: service.id });
    return reply.status(204).send();
  });
}
