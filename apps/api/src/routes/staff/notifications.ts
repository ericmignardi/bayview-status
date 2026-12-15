import { encryptSecret } from '@bayview/core';
import type { NotificationChannel, NotificationDispatcher, PrismaClient } from '@bayview/db';
import {
  createChannelRequestSchema,
  idParamsSchema,
  notificationLogQuerySchema,
  updateChannelRequestSchema,
  type ChannelDto,
  type ChannelListResponse,
  type ChannelResponse,
  type NotificationLogResponse,
  type TestChannelResponse,
} from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import { writeAudit } from '../../lib/audit.js';
import { requireRole } from '../../plugins/auth.js';
import { notFound } from '../../plugins/errors.js';

type ChannelRow = Pick<NotificationChannel, 'id' | 'type' | 'name' | 'enabled' | 'createdAt'> & {
  logs: { ok: boolean; sentAt: Date }[];
};

/** The only place a channel becomes JSON: the webhook URL (a secret) is never included. */
function toChannelDto(channel: ChannelRow): ChannelDto {
  const last = channel.logs[0];
  return {
    id: channel.id,
    type: channel.type,
    name: channel.name,
    enabled: channel.enabled,
    createdAt: channel.createdAt.toISOString(),
    lastDelivery: last ? { ok: last.ok, sentAt: last.sentAt.toISOString() } : null,
  };
}

/** Never select webhookUrlEnc for a response. */
const channelSelect = {
  id: true,
  type: true,
  name: true,
  enabled: true,
  createdAt: true,
  logs: { select: { ok: true, sentAt: true }, orderBy: { sentAt: 'desc' }, take: 1 },
} as const;

/**
 * US-10: Discord channels (admin only). The webhook URL is write-only: encrypted on save,
 * never returned, never in the audit log. A blank URL on update keeps the saved one.
 */
export function notificationRoutes(
  app: FastifyInstance,
  opts: { prisma: PrismaClient; encryptionKey: Buffer; dispatcher: NotificationDispatcher },
): void {
  const { prisma, encryptionKey, dispatcher } = opts;
  const adminOnly = { preHandler: requireRole('ADMIN') };

  async function findChannelOr404(id: string): Promise<ChannelRow> {
    const channel = await prisma.notificationChannel.findUnique({
      where: { id },
      select: channelSelect,
    });
    if (!channel) throw notFound('Channel not found');
    return channel;
  }

  app.get('/api/notifications/channels', adminOnly, async (): Promise<ChannelListResponse> => {
    const channels = await prisma.notificationChannel.findMany({
      select: channelSelect,
      orderBy: { createdAt: 'asc' },
    });
    return { channels: channels.map(toChannelDto) };
  });

  app.post(
    '/api/notifications/channels',
    adminOnly,
    async (request, reply): Promise<ChannelResponse> => {
      const input = createChannelRequestSchema.parse(request.body);
      const channel = await prisma.$transaction(async (tx) => {
        const created = await tx.notificationChannel.create({
          data: {
            type: 'DISCORD',
            name: input.name,
            enabled: input.enabled,
            webhookUrlEnc: encryptSecret(input.webhookUrl, encryptionKey),
          },
          select: channelSelect,
        });
        await writeAudit(tx, request, {
          action: 'notification_channel.created',
          entityType: 'notification_channel',
          entityId: created.id,
          details: { name: created.name, enabled: created.enabled },
        });
        return created;
      });
      void reply.status(201);
      return { channel: toChannelDto(channel) };
    },
  );

  app.put(
    '/api/notifications/channels/:id',
    adminOnly,
    async (request): Promise<ChannelResponse> => {
      const { id } = idParamsSchema.parse(request.params);
      const input = updateChannelRequestSchema.parse(request.body);
      const before = await findChannelOr404(id);
      const channel = await prisma.$transaction(async (tx) => {
        const updated = await tx.notificationChannel.update({
          where: { id },
          data: {
            name: input.name,
            enabled: input.enabled,
            ...(input.webhookUrl
              ? { webhookUrlEnc: encryptSecret(input.webhookUrl, encryptionKey) }
              : {}),
          },
          select: channelSelect,
        });
        await writeAudit(tx, request, {
          action: 'notification_channel.updated',
          entityType: 'notification_channel',
          entityId: id,
          details: {
            name: updated.name,
            enabled: updated.enabled,
            ...(before.name !== updated.name ? { previousName: before.name } : {}),
            webhookChanged: Boolean(input.webhookUrl),
          },
        });
        return updated;
      });
      return { channel: toChannelDto(channel) };
    },
  );

  app.delete('/api/notifications/channels/:id', adminOnly, async (request, reply) => {
    const { id } = idParamsSchema.parse(request.params);
    const channel = await findChannelOr404(id);
    await prisma.$transaction(async (tx) => {
      await tx.notificationChannel.delete({ where: { id } });
      await writeAudit(tx, request, {
        action: 'notification_channel.deleted',
        entityType: 'notification_channel',
        entityId: id,
        details: { name: channel.name },
      });
    });
    return reply.status(204).send();
  });

  app.post(
    '/api/notifications/channels/:id/test',
    adminOnly,
    async (request): Promise<TestChannelResponse> => {
      const { id } = idParamsSchema.parse(request.params);
      const result = await dispatcher.sendTest(id);
      if (!result) throw notFound('Channel not found');
      await writeAudit(prisma, request, {
        action: 'notification_channel.tested',
        entityType: 'notification_channel',
        entityId: id,
        details: { ok: result.ok, ...(result.error ? { error: result.error } : {}) },
      });
      return result;
    },
  );

  app.get(
    '/api/notifications/log',
    adminOnly,
    async (request): Promise<NotificationLogResponse> => {
      const { page, pageSize } = notificationLogQuerySchema.parse(request.query);
      const [total, rows] = await Promise.all([
        prisma.notificationLog.count(),
        prisma.notificationLog.findMany({
          orderBy: { sentAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: {
            id: true,
            sentAt: true,
            event: true,
            ok: true,
            error: true,
            channel: { select: { id: true, name: true } },
            incident: { select: { id: true, title: true } },
          },
        }),
      ]);
      return {
        page,
        pageSize,
        total,
        entries: rows.map((r) => ({ ...r, sentAt: r.sentAt.toISOString() })),
      };
    },
  );
}
