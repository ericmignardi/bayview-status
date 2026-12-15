import { publicStatusResponseSchema, type PublicStatusResponse } from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp, createTestPrisma, resetDatabase } from './helpers.js';
import {
  NOW,
  daysAgo,
  expectNothingInternal,
  minutesAgo,
  seedPublicFixture,
  type PublicFixture,
} from './publicFixtures.js';

const prisma = createTestPrisma();
let app: FastifyInstance;
let fx: PublicFixture;

beforeAll(async () => {
  app = await buildTestApp(prisma, { now: () => NOW });
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDatabase(prisma);
});

// No cookie: the status page is for everyone (US-16).
const getStatus = async () => {
  const res = await app.inject({ method: 'GET', url: '/api/public/status' });
  expect(res.statusCode).toBe(200);
  return { res, body: publicStatusResponseSchema.parse(res.json()) };
};
const helpDesk = (body: PublicStatusResponse) => body.groups[0]?.services[0];

describe('GET /api/public/status', () => {
  it('works signed out and leaks nothing internal', async () => {
    fx = await seedPublicFixture(prisma);
    const { res } = await getStatus();
    expectNothingInternal(res.body);
  });

  it('lists only public services, and drops groups that have none', async () => {
    fx = await seedPublicFixture(prisma);
    const { body } = await getStatus();
    expect(body.groups).toEqual([
      {
        name: 'Office Systems',
        services: [expect.objectContaining({ name: 'Help Desk', status: 'OUTAGE' })],
      },
    ]);
    expect(helpDesk(body)?.description).toBe('The IT help desk portal');
  });

  it('shows active incidents with their newest *public* update, public services only', async () => {
    fx = await seedPublicFixture(prisma);
    // A second public service that's fine, so Help Desk being down is a *partial* outage
    // (and the MAJOR incident on the hidden service must not make it a major one).
    const group = await prisma.serviceGroup.findFirstOrThrow({ where: { name: 'Office Systems' } });
    const assets = await prisma.service.create({ data: { groupId: group.id, name: 'Assets' } });
    await prisma.monitor.create({
      data: { serviceId: assets.id, name: 'Snipe-IT', type: 'HTTP', config: {}, status: 'UP' },
    });

    const { body } = await getStatus();
    expect(body.overall).toBe('PARTIAL_OUTAGE');
    expect(body.activeIncidents).toEqual([
      {
        id: fx.activeIncidentId,
        title: 'Help Desk outage',
        status: 'INVESTIGATING',
        impact: 'MINOR',
        startedAt: minutesAgo(30).toISOString(),
        resolvedAt: null,
        services: ['Help Desk'],
        latestUpdate: {
          status: 'IDENTIFIED',
          message: 'We found the cause and are fixing it.',
          createdAt: minutesAgo(10).toISOString(),
        },
      },
    ]);
  });

  it('lists 14 days of history, today first, with incidents from those days', async () => {
    fx = await seedPublicFixture(prisma);
    // Too old for the history (it started 20 days ago).
    await prisma.incident.create({
      data: {
        title: 'Old incident',
        impact: 'MINOR',
        source: 'MANUAL',
        status: 'RESOLVED',
        startedAt: daysAgo(20),
        resolvedAt: daysAgo(20),
        services: { create: { serviceId: fx.helpDeskId } },
      },
    });

    const { body } = await getStatus();
    expect(body.historyDays).toHaveLength(14);
    expect(body.historyDays[0]).toBe('2026-12-15');
    expect(body.historyDays[13]).toBe('2026-12-02');
    expect(body.recentIncidents.map((i) => i.title)).toEqual([
      'Help Desk outage',
      'Help Desk slow',
    ]);
    expect(body.recentIncidents[1]).toMatchObject({
      status: 'RESOLVED',
      latestUpdate: { message: 'The Help Desk is working normally again.' },
    });
  });

  it('builds 90-day bars from rollups and raw results, by Toronto calendar day', async () => {
    fx = await seedPublicFixture(prisma);
    const helpDeskId = fx.helpDeskId;
    const second = await prisma.monitor.create({
      data: {
        serviceId: helpDeskId,
        name: 'osTicket HTTP',
        type: 'HTTP',
        config: {},
        status: 'UP',
      },
    });
    await prisma.checkResult.deleteMany();
    await prisma.dailyUptime.createMany({
      data: [
        // Two monitors on Dec 10: 100 + 50 ok of 200 checks → 75%.
        {
          monitorId: fx.ldapMonitorId,
          day: new Date('2026-12-10'),
          totalChecks: 100,
          okChecks: 100,
          avgLatencyMs: 9,
        },
        {
          monitorId: second.id,
          day: new Date('2026-12-10'),
          totalChecks: 100,
          okChecks: 50,
          avgLatencyMs: 9,
        },
        // 40 days ago, all failed: on the 90-day bar, but not in the last 30 days.
        {
          monitorId: second.id,
          day: new Date('2026-11-05'),
          totalChecks: 100,
          okChecks: 0,
          avgLatencyMs: 9,
        },
        // Older than 90 days: off the bar.
        {
          monitorId: second.id,
          day: new Date('2026-09-01'),
          totalChecks: 100,
          okChecks: 0,
          avgLatencyMs: 9,
        },
      ],
    });
    await prisma.checkResult.createMany({
      data: [
        // 23:30 on Dec 14 in Toronto (already Dec 15 in UTC): counts for Dec 14.
        {
          monitorId: second.id,
          checkedAt: new Date('2026-12-15T04:30:00Z'),
          ok: true,
          latencyMs: 5,
        },
        // Today, 09:00 in Toronto.
        {
          monitorId: second.id,
          checkedAt: new Date('2026-12-15T14:00:00Z'),
          ok: true,
          latencyMs: 5,
        },
        {
          monitorId: second.id,
          checkedAt: new Date('2026-12-15T14:01:00Z'),
          ok: false,
          latencyMs: 5,
        },
      ],
    });

    const { body } = await getStatus();
    const days = helpDesk(body)?.days ?? [];
    expect(days).toHaveLength(90);
    expect(days[0]?.day).toBe('2026-09-17');
    const day = (d: string) => days.find((x) => x.day === d);
    expect(day('2026-12-10')).toEqual({ day: '2026-12-10', uptime: 75, level: 'down' });
    expect(day('2026-12-11')).toEqual({ day: '2026-12-11', uptime: null, level: 'none' });
    expect(day('2026-12-14')).toEqual({ day: '2026-12-14', uptime: 100, level: 'ok' });
    expect(day('2026-12-15')).toEqual({ day: '2026-12-15', uptime: 50, level: 'down' });
    expect(day('2026-11-05')).toEqual({ day: '2026-11-05', uptime: 0, level: 'down' });
    // Every check in the window, rounded down: (0 + 150 + 1 + 1) ok of (100 + 200 + 1 + 2).
    expect(helpDesk(body)?.uptime90d).toBe(50.16);
    // The last 30 days leave Nov 5 out: (150 + 1 + 1) of (200 + 1 + 2).
    expect(helpDesk(body)?.uptime30d).toBe(74.87);
  });

  it('shows "no data" on the first run', async () => {
    const group = await prisma.serviceGroup.create({ data: { name: 'Office Systems' } });
    const service = await prisma.service.create({ data: { groupId: group.id, name: 'Help Desk' } });
    await prisma.monitor.create({
      data: { serviceId: service.id, name: 'm', type: 'TCP', config: {} }, // PENDING
    });

    const { body } = await getStatus();
    expect(body.overall).toBe('NO_DATA');
    expect(helpDesk(body)).toMatchObject({ status: 'UNKNOWN', uptime90d: null, uptime30d: null });
    expect(helpDesk(body)?.days.every((d) => d.level === 'none')).toBe(true);
    expect(body.activeIncidents).toEqual([]);
    expect(body.recentIncidents).toEqual([]);
  });

  it('is all operational when every service is up and nothing is open', async () => {
    const group = await prisma.serviceGroup.create({ data: { name: 'Office Systems' } });
    const service = await prisma.service.create({ data: { groupId: group.id, name: 'Help Desk' } });
    await prisma.monitor.create({
      data: { serviceId: service.id, name: 'm', type: 'TCP', config: {}, status: 'UP' },
    });
    // A disabled monitor that's DOWN doesn't count (same rule as the dashboard).
    await prisma.monitor.create({
      data: {
        serviceId: service.id,
        name: 'n',
        type: 'TCP',
        config: {},
        status: 'DOWN',
        enabled: false,
      },
    });

    const { body } = await getStatus();
    expect(body.overall).toBe('OPERATIONAL');
    expect(helpDesk(body)?.status).toBe('OPERATIONAL');
  });
});
