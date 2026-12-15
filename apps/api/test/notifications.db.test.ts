import type { FetchLike } from '@bayview/core';
import {
  apiErrorSchema,
  channelListResponseSchema,
  channelResponseSchema,
  notificationLogResponseSchema,
  testChannelResponseSchema,
} from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildTestApp,
  createTestDispatcher,
  createTestPrisma,
  createUser,
  csrf,
  resetDatabase,
  signInCookie,
} from './helpers.js';

const prisma = createTestPrisma();
const fetch = vi.fn<FetchLike>();
let app: FastifyInstance;
let adminCookie: string;
let techCookie: string;

const WEBHOOK = 'https://discord.com/api/webhooks/123456/SECRET-TOKEN-abc';
const WEBHOOK_2 = 'https://discord.com/api/webhooks/654321/OTHER-TOKEN-xyz';

beforeAll(async () => {
  app = await buildTestApp(prisma, { dispatcher: createTestDispatcher(prisma, fetch) });
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  fetch.mockReset().mockResolvedValue({ ok: true, status: 204 });
  await resetDatabase(prisma);
  await createUser(prisma, { email: 'admin@bayview.local', role: 'ADMIN' });
  await createUser(prisma, { email: 'tech@bayview.local' });
  adminCookie = await signInCookie(app, 'admin@bayview.local');
  techCookie = await signInCookie(app, 'tech@bayview.local');
});

const send = (
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
  cookie = adminCookie,
) =>
  app.inject({
    method,
    url,
    headers: { ...(method === 'GET' ? {} : csrf), cookie },
    ...(payload ? { payload } : method === 'GET' || method === 'DELETE' ? {} : { payload: {} }),
  });

async function createChannel(webhookUrl = WEBHOOK) {
  const res = await send('POST', '/api/notifications/channels', { name: '#it-alerts', webhookUrl });
  expect(res.statusCode).toBe(201);
  return channelResponseSchema.parse(res.json()).channel;
}

describe('notification channels', () => {
  it('creates a channel and never returns or audits the webhook URL', async () => {
    const channel = await createChannel();
    expect(channel).toMatchObject({
      name: '#it-alerts',
      type: 'DISCORD',
      enabled: true,
      lastDelivery: null,
    });

    const list = await send('GET', '/api/notifications/channels');
    expect(channelListResponseSchema.parse(list.json()).channels).toHaveLength(1);
    expect(list.body).not.toContain('SECRET-TOKEN');
    expect(list.body).not.toContain('webhook');

    const row = await prisma.notificationChannel.findUniqueOrThrow({ where: { id: channel.id } });
    expect(Buffer.from(row.webhookUrlEnc).toString('utf8')).not.toContain('SECRET-TOKEN');

    const audit = await prisma.auditLog.findMany({ where: { entityType: 'notification_channel' } });
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain('SECRET-TOKEN');
  });

  it('refuses a webhook URL that is not Discord', async () => {
    const res = await send('POST', '/api/notifications/channels', {
      name: 'x',
      webhookUrl: 'https://10.10.10.3/api/webhooks/1/abc',
    });
    expect(res.statusCode).toBe(400);
    expect(apiErrorSchema.parse(res.json()).error.fields).toHaveProperty(['webhookUrl']);
  });

  it('keeps the saved webhook when the field is blank, and replaces it when given', async () => {
    const channel = await createChannel();
    const keep = await send('PUT', `/api/notifications/channels/${channel.id}`, {
      name: 'IT alerts',
      webhookUrl: '',
      enabled: false,
    });
    expect(channelResponseSchema.parse(keep.json()).channel).toMatchObject({
      name: 'IT alerts',
      enabled: false,
    });
    await send('POST', `/api/notifications/channels/${channel.id}/test`);
    expect(fetch.mock.calls[0]?.[0]).toBe(WEBHOOK);

    await send('PUT', `/api/notifications/channels/${channel.id}`, {
      name: 'IT alerts',
      webhookUrl: WEBHOOK_2,
      enabled: true,
    });
    await send('POST', `/api/notifications/channels/${channel.id}/test`);
    expect(fetch.mock.calls[1]?.[0]).toBe(WEBHOOK_2);

    const audit = await prisma.auditLog.findMany({
      where: { action: 'notification_channel.updated' },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.map((a) => (a.details as { webhookChanged: boolean }).webhookChanged)).toEqual([
      false,
      true,
    ]);
    expect(JSON.stringify(audit)).not.toContain('TOKEN');
  });

  it('sends a test message and shows it in the delivery log', async () => {
    fetch.mockResolvedValueOnce({ ok: false, status: 404 });
    const channel = await createChannel();
    const res = await send('POST', `/api/notifications/channels/${channel.id}/test`);
    expect(testChannelResponseSchema.parse(res.json())).toEqual({
      ok: false,
      error: 'Discord replied HTTP 404 (webhook deleted or wrong URL?)',
    });

    const log = notificationLogResponseSchema.parse(
      (await send('GET', '/api/notifications/log')).json(),
    );
    expect(log.total).toBe(1);
    expect(log.entries[0]).toMatchObject({
      event: 'TEST',
      ok: false,
      channel: { id: channel.id, name: '#it-alerts' },
      incident: null,
    });
    const list = channelListResponseSchema.parse(
      (await send('GET', '/api/notifications/channels')).json(),
    );
    expect(list.channels[0]?.lastDelivery).toMatchObject({ ok: false });
  });

  it('deletes a channel', async () => {
    const channel = await createChannel();
    expect((await send('DELETE', `/api/notifications/channels/${channel.id}`)).statusCode).toBe(
      204,
    );
    expect(await prisma.notificationChannel.count()).toBe(0);
    expect((await send('DELETE', `/api/notifications/channels/${channel.id}`)).statusCode).toBe(
      404,
    );
  });

  it.each([
    ['GET', '/api/notifications/channels'],
    ['POST', '/api/notifications/channels'],
    ['GET', '/api/notifications/log'],
  ] as const)('is admin only: technician gets 403 on %s %s', async (method, url) => {
    expect((await send(method, url, undefined, techCookie)).statusCode).toBe(403);
  });
});
