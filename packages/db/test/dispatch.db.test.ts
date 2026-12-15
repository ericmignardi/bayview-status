import { encryptSecret, type FetchLike } from '@bayview/core';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDispatcher,
  createPrismaClient,
  incidentLink,
  type DispatchLog,
  type PrismaClient,
} from '../src/index.js';

const prisma: PrismaClient = createPrismaClient(process.env.TEST_DATABASE_URL ?? '');
afterAll(() => prisma.$disconnect());

const key = Buffer.alloc(32, 9);
const WEBHOOK = 'https://discord.com/api/webhooks/111/SECRET-TOKEN';
let incidentId: string;
let channelId: string;

beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "Incident", "NotificationChannel", "Service", "ServiceGroup" RESTART IDENTITY CASCADE',
  );
  const group = await prisma.serviceGroup.create({ data: { name: 'Office Systems' } });
  const service = await prisma.service.create({ data: { name: 'Help Desk', groupId: group.id } });
  incidentId = (
    await prisma.incident.create({
      data: {
        title: 'Help Desk outage',
        impact: 'MAJOR',
        source: 'AUTO',
        services: { create: { serviceId: service.id } },
      },
    })
  ).id;
  channelId = (
    await prisma.notificationChannel.create({
      data: { name: '#it-alerts', webhookUrlEnc: encryptSecret(WEBHOOK, key) },
    })
  ).id;
});

function setup(fetch: FetchLike) {
  const warn = vi.fn<DispatchLog['warn']>();
  const dispatcher = createDispatcher({
    prisma,
    encryptionKey: key,
    publicBaseUrl: 'http://localhost:3000/',
    log: { warn },
    fetch,
    retryDelayMs: 5,
  });
  return { dispatcher, warn };
}

const alert = () => ({
  incidentId,
  event: 'OPENED' as const,
  status: 'INVESTIGATING' as const,
  message: "We're aware of a problem with Help Desk and are investigating.",
});

describe('dispatcher.send', () => {
  it('posts the embed to each enabled channel and logs the delivery', async () => {
    const fetch = vi.fn<FetchLike>().mockResolvedValue({ ok: true, status: 204 });
    await prisma.notificationChannel.create({
      data: { name: 'disabled', enabled: false, webhookUrlEnc: encryptSecret(WEBHOOK, key) },
    });
    const { dispatcher } = setup(fetch);
    dispatcher.send([alert()]);
    await dispatcher.idle();

    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(WEBHOOK);
    const body = JSON.parse(init?.body ?? '{}') as {
      embeds: { title: string; url: string; fields: { name: string; value: string }[] }[];
    };
    expect(body.embeds[0]?.title).toBe('Incident opened: Help Desk outage');
    expect(body.embeds[0]?.url).toBe(incidentLink('http://localhost:3000', incidentId));
    expect(body.embeds[0]?.fields).toContainEqual({ name: 'Service', value: 'Help Desk' });

    expect(await prisma.notificationLog.findMany()).toMatchObject([
      { channelId, incidentId, event: 'OPENED', ok: true, error: null },
    ]);
  });

  it('retries a failed delivery once and logs both attempts, without throwing', async () => {
    const fetch = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce({ ok: false, status: 500 })
      .mockResolvedValueOnce({ ok: true, status: 204 });
    const { dispatcher, warn } = setup(fetch);
    dispatcher.send([alert()]);
    await dispatcher.idle();
    expect(fetch).toHaveBeenCalledTimes(2);
    const logs = await prisma.notificationLog.findMany({ orderBy: { sentAt: 'asc' } });
    expect(logs.map((l) => [l.ok, l.error])).toEqual([
      [false, 'Discord replied HTTP 500'],
      [true, null],
    ]);
    expect(warn).toHaveBeenCalledOnce();
    expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET-TOKEN');
  });

  it('logs a webhook that cannot be decrypted and does not send', async () => {
    const fetch = vi.fn<FetchLike>();
    await prisma.notificationChannel.update({
      where: { id: channelId },
      data: { webhookUrlEnc: encryptSecret(WEBHOOK, Buffer.alloc(32, 1)) },
    });
    const { dispatcher } = setup(fetch);
    dispatcher.send([alert()]);
    await dispatcher.idle();
    expect(fetch).not.toHaveBeenCalled();
    expect((await prisma.notificationLog.findFirstOrThrow()).error).toMatch(/decrypt/);
  });

  it('survives a database error without throwing', async () => {
    const fetch = vi.fn<FetchLike>();
    const { dispatcher, warn } = setup(fetch);
    dispatcher.send([{ ...alert(), incidentId: 'not-a-uuid' }]);
    await dispatcher.idle();
    expect(fetch).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ incidentId: 'not-a-uuid' }),
      'could not prepare notification',
    );
  });
});

describe('dispatcher.sendTest', () => {
  it('sends one test message and logs it as TEST', async () => {
    const fetch = vi.fn<FetchLike>().mockResolvedValue({ ok: false, status: 404 });
    const { dispatcher } = setup(fetch);
    expect(await dispatcher.sendTest(channelId)).toEqual({
      ok: false,
      error: 'Discord replied HTTP 404 (webhook deleted or wrong URL?)',
    });
    expect(fetch).toHaveBeenCalledOnce(); // no retry for an interactive test
    expect(await prisma.notificationLog.findMany()).toMatchObject([
      { channelId, incidentId: null, event: 'TEST', ok: false },
    ]);
  });

  it('returns null for an unknown channel', async () => {
    const { dispatcher } = setup(vi.fn<FetchLike>());
    expect(await dispatcher.sendTest('0193a3c4-0000-7000-8000-000000000099')).toBeNull();
  });
});
