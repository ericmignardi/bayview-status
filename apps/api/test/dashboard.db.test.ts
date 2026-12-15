import {
  WORKER_HEARTBEAT_KEY,
  checkResultListResponseSchema,
  dashboardResponseSchema,
  latencySeriesResponseSchema,
  monitorStatsResponseSchema,
} from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  buildTestApp,
  createTestPrisma,
  createUser,
  resetDatabase,
  signInCookie,
} from './helpers.js';

const prisma = createTestPrisma();
const NOW = new Date('2026-12-15T12:00:00.000Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

let app: FastifyInstance;
let cookie: string;
let monitorId: string;

beforeAll(async () => {
  app = await buildTestApp(prisma, { now: () => NOW });
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDatabase(prisma);
  await createUser(prisma, { email: 'tech@bayview.local' }); // technicians can read all of it
  cookie = await signInCookie(app, 'tech@bayview.local');
  const group = await prisma.serviceGroup.create({ data: { name: 'Office Systems' } });
  const service = await prisma.service.create({ data: { groupId: group.id, name: 'Help Desk' } });
  const monitor = await prisma.monitor.create({
    data: {
      serviceId: service.id,
      name: 'osTicket HTTP',
      type: 'HTTP',
      config: { url: 'https://helpdesk.bayview.local' },
      status: 'UP',
      lastCheckedAt: minutesAgo(1),
    },
  });
  monitorId = monitor.id;
  await prisma.monitor.create({
    data: {
      serviceId: service.id,
      name: 'Paused one',
      type: 'PING',
      config: { host: 'x' },
      status: 'PAUSED',
    },
  });
});

const get = (url: string) => app.inject({ method: 'GET', url, headers: { cookie } });

async function addResults(rows: { at: Date; ok: boolean; latencyMs: number; details?: object }[]) {
  await prisma.checkResult.createMany({
    data: rows.map((r) => ({
      monitorId,
      checkedAt: r.at,
      ok: r.ok,
      latencyMs: r.latencyMs,
      message: r.ok ? 'HTTP 200' : 'Connection refused (ECONNREFUSED)',
      details: r.details ?? {},
    })),
  });
}

describe('GET /api/dashboard', () => {
  it('groups monitors by service with uptime, latency and a 24-point sparkline', async () => {
    await addResults([
      { at: minutesAgo(1), ok: true, latencyMs: 40 },
      { at: minutesAgo(2), ok: true, latencyMs: 60 },
      { at: minutesAgo(3), ok: false, latencyMs: 10_000 },
      { at: minutesAgo(90), ok: true, latencyMs: 100 },
      { at: daysAgo(2), ok: false, latencyMs: 1 }, // outside 24 h
    ]);
    await prisma.appSetting.create({
      data: { key: WORKER_HEARTBEAT_KEY, value: { at: minutesAgo(0.5).toISOString() } },
    });

    const res = await get('/api/dashboard');
    expect(res.statusCode).toBe(200);
    const body = dashboardResponseSchema.parse(res.json());
    expect(body.checker).toEqual({ heartbeatAt: minutesAgo(0.5).toISOString(), offline: false });

    const service = body.groups[0]?.services[0];
    // The paused monitor is ignored, so the service is operational.
    expect(service?.status).toBe('OPERATIONAL');
    const row = service?.monitors.find((m) => m.id === monitorId);
    expect(row).toMatchObject({
      lastLatencyMs: 40,
      uptime24h: 75,
      target: 'https://helpdesk.bayview.local',
    });
    expect(row?.sparkline).toHaveLength(24);
    // Newest hour: average of successful checks only (the 10 s timeout is left out).
    expect(row?.sparkline[23]).toBe(50);
    expect(row?.sparkline[22]).toBe(100);
    expect(row?.sparkline[0]).toBeNull();
    // Monitor names are fine here (staff only); the bind password never is.
    expect(res.body).not.toContain('secretEnc');
  });

  it('reports the checker offline when the heartbeat is missing or over 2 minutes old', async () => {
    expect(
      dashboardResponseSchema.parse((await get('/api/dashboard')).json()).checker.offline,
    ).toBe(true);
    await prisma.appSetting.create({
      data: { key: WORKER_HEARTBEAT_KEY, value: { at: minutesAgo(2.5).toISOString() } },
    });
    expect(
      dashboardResponseSchema.parse((await get('/api/dashboard')).json()).checker.offline,
    ).toBe(true);
  });

  it('pins open, unacknowledged incidents, oldest first (US-05)', async () => {
    const service = await prisma.service.findFirstOrThrow();
    const mk = (title: string, data: object) =>
      prisma.incident.create({
        data: {
          title,
          impact: 'MINOR',
          source: 'AUTO',
          services: { create: { serviceId: service.id } },
          ...data,
        },
      });
    await mk('Newer', { startedAt: minutesAgo(5) });
    await mk('Older', { startedAt: minutesAgo(30) });
    await mk('Acknowledged', { startedAt: minutesAgo(10), acknowledgedAt: minutesAgo(9) });
    await mk('Resolved', { status: 'RESOLVED', startedAt: minutesAgo(60), resolvedAt: NOW });

    const body = dashboardResponseSchema.parse((await get('/api/dashboard')).json());
    expect(body.pinnedIncidents.map((i) => i.title)).toEqual(['Older', 'Newer']);
    expect(body.pinnedIncidents[0]?.services).toEqual([{ id: service.id, name: 'Help Desk' }]);
  });

  it('needs a signed-in user', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/dashboard' });
    expect(res.statusCode).toBe(401);
  });
});

describe('GET /api/monitors/:id/stats', () => {
  it('computes 24 h / 7 d / 30 d uptime, using rollups for older days', async () => {
    await addResults([
      { at: minutesAgo(10), ok: true, latencyMs: 10 },
      { at: minutesAgo(20), ok: false, latencyMs: 10 },
      { at: daysAgo(3), ok: true, latencyMs: 10 },
      { at: daysAgo(3), ok: true, latencyMs: 10 },
    ]);
    // A rollup for 20 days ago (raw results already purged) and a stale one for 3 days ago
    // that the raw results replace.
    await prisma.dailyUptime.createMany({
      data: [
        { monitorId, day: new Date('2026-11-25'), totalChecks: 4, okChecks: 0, avgLatencyMs: 5 },
        { monitorId, day: new Date('2026-12-12'), totalChecks: 99, okChecks: 0, avgLatencyMs: 5 },
      ],
    });

    const stats = monitorStatsResponseSchema.parse(
      (await get(`/api/monitors/${monitorId}/stats`)).json(),
    );
    expect(stats.uptime).toEqual({ h24: 50, d7: 75, d30: 37.5 }); // 3 ok of 8
    expect(stats.cert).toBeNull();
  });

  it('reports certificate expiry from the latest check that saw one', async () => {
    const validTo = new Date(NOW.getTime() + 20 * 86_400_000).toISOString();
    await addResults([
      {
        at: minutesAgo(5),
        ok: true,
        latencyMs: 10,
        details: {
          tls: {
            validTo,
            validFrom: daysAgo(70).toISOString(),
            subject: 'helpdesk',
            issuer: 'Bayview Root CA',
          },
        },
      },
      { at: minutesAgo(1), ok: false, latencyMs: 10 }, // a failed check with no certificate
    ]);
    const stats = monitorStatsResponseSchema.parse(
      (await get(`/api/monitors/${monitorId}/stats`)).json(),
    );
    expect(stats.cert).toEqual({
      validTo,
      daysRemaining: 20,
      level: 'warning',
      subject: 'helpdesk',
      issuer: 'Bayview Root CA',
    });
  });

  it('returns null uptime with no data, and 404 for an unknown monitor', async () => {
    const stats = monitorStatsResponseSchema.parse(
      (await get(`/api/monitors/${monitorId}/stats`)).json(),
    );
    expect(stats.uptime).toEqual({ h24: null, d7: null, d30: null });
    expect((await get('/api/monitors/0193a3c4-0000-7000-8000-000000000999/stats')).statusCode).toBe(
      404,
    );
  });
});

describe('GET /api/monitors/:id/latency', () => {
  it('buckets results and includes status changes', async () => {
    await addResults([
      { at: new Date('2026-12-15T11:56:00Z'), ok: true, latencyMs: 30 },
      { at: new Date('2026-12-15T11:57:00Z'), ok: false, latencyMs: 9000 },
      { at: new Date('2026-12-15T11:50:30Z'), ok: false, latencyMs: 9000 },
    ]);
    await prisma.statusEvent.create({
      data: { monitorId, fromStatus: 'UP', toStatus: 'DOWN', at: new Date('2026-12-15T11:58:00Z') },
    });

    const series = latencySeriesResponseSchema.parse(
      (await get(`/api/monitors/${monitorId}/latency?range=24h`)).json(),
    );
    expect(series.bucketSec).toBe(300);
    expect(series.points).toEqual([
      { at: '2026-12-15T11:50:00.000Z', avgLatencyMs: null, checks: 1, failures: 1 },
      { at: '2026-12-15T11:55:00.000Z', avgLatencyMs: 30, checks: 2, failures: 1 },
    ]);
    expect(series.events).toEqual([{ at: '2026-12-15T11:58:00.000Z', from: 'UP', to: 'DOWN' }]);

    const week = latencySeriesResponseSchema.parse(
      (await get(`/api/monitors/${monitorId}/latency?range=7d`)).json(),
    );
    expect(week.bucketSec).toBe(3600);
    expect((await get(`/api/monitors/${monitorId}/latency?range=1y`)).statusCode).toBe(400);
  });
});

describe('GET /api/monitors/:id/results', () => {
  it('returns the last 50, newest first', async () => {
    await addResults(
      Array.from({ length: 55 }, (_, i) => ({ at: minutesAgo(i), ok: i % 2 === 0, latencyMs: i })),
    );
    const { results } = checkResultListResponseSchema.parse(
      (await get(`/api/monitors/${monitorId}/results`)).json(),
    );
    expect(results).toHaveLength(50);
    expect(results[0]).toMatchObject({ latencyMs: 0, ok: true, message: 'HTTP 200' });
    expect(results[49]?.latencyMs).toBe(49);
  });
});
