import {
  decryptSecret,
  encryptSecret,
  pause,
  resume,
  runMonitorCheck,
  type CheckOutcome,
  type MonitorCheckInput,
} from '@bayview/core';
import type { Monitor, Prisma, PrismaClient } from '@bayview/db';
import {
  deleteMonitorRequestSchema,
  idParamsSchema,
  monitorRequestSchema,
  testMonitorRequestSchema,
  type MonitorRequest,
  type MonitorResponse,
  type MonitorStatus,
  type TestMonitorResponse,
} from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import { writeAudit } from '../../lib/audit.js';
import { stableJson, toJsonObject, toMonitorDto } from '../../lib/monitorDto.js';
import { publishEvent } from '../../lib/publish.js';
import { requireAuth, requireRole } from '../../plugins/auth.js';
import { ApiError, notFound } from '../../plugins/errors.js';

export interface MonitorRouteOptions {
  prisma: PrismaClient;
  encryptionKey: Buffer;
  /** SIMULATED monitors can only be created in demo mode (US-03). */
  demoMode: boolean;
  /** Swappable for tests; defaults to the real drivers. */
  check?: (input: MonitorCheckInput) => Promise<CheckOutcome>;
}

const fieldError = (field: string, message: string) =>
  new ApiError(400, 'VALIDATION', 'Some fields need attention.', { [field]: [message] });

const BIND_PASSWORD_REQUIRED = 'Enter the bind password';

/** The bind password from a request, or undefined when it was left blank ("keep"). */
function newSecret(input: { type: string; bindPassword?: string | undefined }): string | undefined {
  if (input.type !== 'LDAP' || !input.bindPassword) return undefined;
  return input.bindPassword;
}

/** Locks the monitor row (like the worker does) so a status write can't race a check. */
async function lockMonitor(tx: Prisma.TransactionClient, id: string) {
  const [row] = await tx.$queryRaw<{ status: MonitorStatus }[]>`
    SELECT status FROM "Monitor" WHERE id = ${id}::uuid FOR UPDATE`;
  return row;
}

/** Writes a status change the same way the worker does: row, StatusEvent, NOTIFY. */
async function changeStatus(
  tx: Prisma.TransactionClient,
  id: string,
  from: MonitorStatus,
  to: MonitorStatus,
  at: Date,
): Promise<void> {
  // Raw SQL so Prisma's @updatedAt isn't bumped: the scheduler reads updatedAt as
  // "the configuration was edited".
  await tx.$executeRaw`
    UPDATE "Monitor" SET status = ${to}::"MonitorStatus", "consecutiveFailures" = 0,
      "consecutiveSuccesses" = 0, "lastStatusChangeAt" = ${at}
    WHERE id = ${id}::uuid`;
  await tx.statusEvent.create({ data: { monitorId: id, fromStatus: from, toStatus: to, at } });
  await publishEvent(tx, {
    type: 'monitor.status',
    monitorId: id,
    from,
    to,
    at: at.toISOString(),
  });
}

/** Monitor columns from a validated request (everything except the secret). */
function monitorData(input: MonitorRequest) {
  return {
    serviceId: input.serviceId,
    name: input.name,
    type: input.type,
    intervalSec: input.intervalSec,
    timeoutMs: input.timeoutSec * 1000,
    failureThreshold: input.failureThreshold,
    recoveryThreshold: input.recoveryThreshold,
    enabled: input.enabled,
    config: toJsonObject(input.config),
  };
}

/** US-03, US-04, US-07: monitor configuration. Staff can read; only admins can change. */
export function monitorRoutes(app: FastifyInstance, opts: MonitorRouteOptions): void {
  const { prisma, encryptionKey, demoMode } = opts;
  const check = opts.check ?? runMonitorCheck;
  const adminOnly = { preHandler: requireRole('ADMIN') };

  async function monitorOr404(id: string): Promise<Monitor> {
    const monitor = await prisma.monitor.findUnique({ where: { id } });
    if (!monitor) throw notFound('Monitor not found');
    return monitor;
  }

  async function assertServiceExists(serviceId: string): Promise<void> {
    const service = await prisma.service.findUnique({ where: { id: serviceId } });
    if (!service) throw fieldError('serviceId', 'Choose a service');
  }

  const assertTypeAllowed = (type: string) => {
    if (type === 'SIMULATED' && !demoMode) {
      throw fieldError('type', 'Simulated monitors are only available in demo mode');
    }
  };

  app.get(
    '/api/monitors/:id',
    { preHandler: requireAuth },
    async (request): Promise<MonitorResponse> => {
      const { id } = idParamsSchema.parse(request.params);
      return { monitor: toMonitorDto(await monitorOr404(id)) };
    },
  );

  app.post('/api/monitors', adminOnly, async (request, reply): Promise<MonitorResponse> => {
    const input = monitorRequestSchema.parse(request.body);
    assertTypeAllowed(input.type);
    await assertServiceExists(input.serviceId);
    const secret = newSecret(input);
    if (input.type === 'LDAP' && !secret) throw fieldError('bindPassword', BIND_PASSWORD_REQUIRED);

    const monitor = await prisma.monitor.create({
      data: {
        ...monitorData(input),
        secretEnc: secret ? encryptSecret(secret, encryptionKey) : null,
      },
    });
    await writeAudit(prisma, request, {
      action: 'monitor.created',
      entityType: 'monitor',
      entityId: monitor.id,
      // Config never holds secrets; the bind password lives only in secretEnc.
      details: { name: monitor.name, type: monitor.type, config: toJsonObject(input.config) },
    });
    await publishEvent(prisma, { type: 'config.changed', entity: 'monitor', id: monitor.id });
    void reply.status(201);
    return { monitor: toMonitorDto(monitor) };
  });

  app.put('/api/monitors/:id', adminOnly, async (request): Promise<MonitorResponse> => {
    const { id } = idParamsSchema.parse(request.params);
    const input = monitorRequestSchema.parse(request.body);
    const before = await monitorOr404(id);
    // Editing an existing simulated monitor outside demo mode is fine; creating one isn't.
    if (input.type !== before.type) assertTypeAllowed(input.type);
    if (input.serviceId !== before.serviceId) await assertServiceExists(input.serviceId);

    const secret = newSecret(input);
    let secretEnc: Uint8Array<ArrayBuffer> | null;
    if (input.type !== 'LDAP') secretEnc = null;
    else if (secret) secretEnc = encryptSecret(secret, encryptionKey);
    else if (before.type === 'LDAP' && before.secretEnc) secretEnc = before.secretEnc;
    else throw fieldError('bindPassword', BIND_PASSWORD_REQUIRED);

    const data = monitorData(input);
    const changed = (Object.keys(data) as (keyof typeof data)[]).filter((key) =>
      key === 'config'
        ? stableJson(data.config) !== stableJson(before.config)
        : data[key] !== before[key],
    );
    const secretChanged =
      secret !== undefined || (before.secretEnc !== null) !== (secretEnc !== null);
    // A new target means the old status says nothing about it: start again from PENDING.
    const targetChanged = changed.includes('type') || changed.includes('config') || secretChanged;

    const monitor = await prisma.$transaction(async (tx) => {
      const row = await lockMonitor(tx, id);
      if (!row) throw notFound('Monitor not found');
      await tx.monitor.update({ where: { id }, data: { ...data, secretEnc } });
      if (targetChanged && row.status !== 'PAUSED' && row.status !== 'PENDING') {
        await changeStatus(tx, id, row.status, 'PENDING', new Date());
      }
      await publishEvent(tx, { type: 'config.changed', entity: 'monitor', id });
      return tx.monitor.findUniqueOrThrow({ where: { id } });
    });

    await writeAudit(prisma, request, {
      action: 'monitor.updated',
      entityType: 'monitor',
      entityId: id,
      details: {
        name: monitor.name,
        changed: [...changed, ...(secretChanged ? ['bindPassword'] : [])],
      },
    });
    return { monitor: toMonitorDto(monitor) };
  });

  for (const action of ['pause', 'resume'] as const) {
    app.post(
      `/api/monitors/:id/${action}`,
      adminOnly,
      async (request): Promise<MonitorResponse> => {
        const { id } = idParamsSchema.parse(request.params);
        const monitor = await prisma.$transaction(async (tx) => {
          const row = await lockMonitor(tx, id);
          if (!row) throw notFound('Monitor not found');
          if (action === 'resume' && row.status !== 'PAUSED') {
            throw new ApiError(409, 'CONFLICT', 'Only a paused monitor can be resumed.');
          }
          const t = action === 'pause' ? pause(row) : resume(row);
          if (t.changed) await changeStatus(tx, id, row.status, t.nextStatus, new Date());
          return tx.monitor.findUniqueOrThrow({ where: { id } });
        });
        await writeAudit(prisma, request, {
          action: action === 'pause' ? 'monitor.paused' : 'monitor.resumed',
          entityType: 'monitor',
          entityId: id,
          details: { name: monitor.name },
        });
        return { monitor: toMonitorDto(monitor) };
      },
    );
  }

  app.delete('/api/monitors/:id', adminOnly, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const { confirmName } = deleteMonitorRequestSchema.parse(request.body ?? {});
    const monitor = await monitorOr404(id);
    // US-07: checked on the server too, not just by the dialog's disabled button.
    if (confirmName.trim() !== monitor.name) {
      throw fieldError('confirmName', 'Type the monitor name exactly to confirm');
    }
    // Cascades to its CheckResults, StatusEvents and DailyUptime rollups.
    await prisma.monitor.delete({ where: { id } });
    await writeAudit(prisma, request, {
      action: 'monitor.deleted',
      entityType: 'monitor',
      entityId: id,
      details: { name: monitor.name, type: monitor.type },
    });
    await publishEvent(prisma, { type: 'config.changed', entity: 'monitor', id });
    return reply.status(204).send();
  });

  /** US-04 "Test now": runs the check once from the server. Stores nothing. */
  app.post('/api/monitors/test', adminOnly, async (request): Promise<TestMonitorResponse> => {
    const input = testMonitorRequestSchema.parse(request.body);
    assertTypeAllowed(input.type);

    let secret: string | null = null;
    if (input.type === 'LDAP') {
      secret = newSecret(input) ?? null;
      if (!secret && input.monitorId) {
        // Editing a saved monitor with the password left blank: test with the saved one.
        const saved = await prisma.monitor.findUnique({
          where: { id: input.monitorId },
          select: { secretEnc: true },
        });
        if (saved?.secretEnc) {
          try {
            secret = decryptSecret(saved.secretEnc, encryptionKey);
          } catch {
            return {
              ok: false,
              latencyMs: 0,
              message: 'Could not decrypt the saved secret (was APP_ENCRYPTION_KEY changed?)',
              details: {},
            };
          }
        }
      }
      if (!secret) throw fieldError('bindPassword', BIND_PASSWORD_REQUIRED);
    }

    const outcome = await check({
      type: input.type,
      config: input.config,
      secret,
      timeoutMs: input.timeoutSec * 1000,
    });
    return {
      ok: outcome.ok,
      latencyMs: outcome.latencyMs,
      message: outcome.message,
      details: toJsonObject(outcome.details),
    };
  });
}
