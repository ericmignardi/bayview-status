import { encryptSecret, parseEncryptionKey, type FetchLike } from '@bayview/core';
import {
  apiErrorSchema,
  incidentListResponseSchema,
  incidentResponseSchema,
  type IncidentDetailDto,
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
  testEnv,
} from './helpers.js';

const prisma = createTestPrisma();
const fetch = vi.fn<FetchLike>();
const dispatcher = createTestDispatcher(prisma, fetch);
const NOW = new Date('2026-12-15T15:00:00.000Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

let app: FastifyInstance;
let cookie: string;
let techId: string;
let serviceId: string;
let otherServiceId: string;

beforeAll(async () => {
  app = await buildTestApp(prisma, { now: () => NOW, dispatcher });
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  fetch.mockReset().mockResolvedValue({ ok: true, status: 204 });
  await resetDatabase(prisma);
  techId = (await createUser(prisma, { email: 'tech@bayview.local', name: 'Tess Tech' })).id;
  cookie = await signInCookie(app, 'tech@bayview.local');
  const group = await prisma.serviceGroup.create({ data: { name: 'Office Systems' } });
  serviceId = (await prisma.service.create({ data: { groupId: group.id, name: 'Help Desk' } })).id;
  otherServiceId = (
    await prisma.service.create({ data: { groupId: group.id, name: 'Asset Inventory' } })
  ).id;
  await prisma.notificationChannel.create({
    data: {
      name: '#it-alerts',
      webhookUrlEnc: encryptSecret(
        'https://discord.com/api/webhooks/1/TOKEN',
        parseEncryptionKey(testEnv.APP_ENCRYPTION_KEY),
      ),
    },
  });
});

const get = (url: string) => app.inject({ method: 'GET', url, headers: { cookie } });
const post = (url: string, payload: object = {}) =>
  app.inject({ method: 'POST', url, headers: { ...csrf, cookie }, payload });

/** An AUTO incident as the worker would leave it. */
async function autoIncident(startedMinutesAgo = 10) {
  const incident = await prisma.incident.create({
    data: {
      title: 'Help Desk outage',
      impact: 'MAJOR',
      source: 'AUTO',
      startedAt: minutesAgo(startedMinutesAgo),
      services: { create: { serviceId } },
      updates: {
        create: [
          {
            status: 'INVESTIGATING',
            isPublic: false,
            message: 'Automated: osTicket web failing: connect ECONNREFUSED',
            createdAt: minutesAgo(startedMinutesAgo),
          },
          {
            status: 'INVESTIGATING',
            isPublic: true,
            message: "We're aware of a problem with Help Desk and are investigating.",
            createdAt: minutesAgo(startedMinutesAgo),
          },
        ],
      },
    },
  });
  return incident.id;
}

const incidentOf = (res: { json: () => unknown }): IncidentDetailDto =>
  incidentResponseSchema.parse(res.json()).incident;

/** Bodies sent to Discord, once background deliveries have finished. */
async function discordTitles(): Promise<string[]> {
  await dispatcher.idle();
  return fetch.mock.calls.map(([, init]) => {
    const body = JSON.parse(init.body) as { embeds: { title: string }[] };
    return body.embeds[0]?.title ?? '';
  });
}

describe('the full incident workflow (PLAN Phase 4 "done when")', () => {
  it('acknowledge → update → resolve, with timeline, MTTA/MTTR, audit and alerts', async () => {
    const id = await autoIncident(10);

    const acked = incidentOf(await post(`/api/incidents/${id}/acknowledge`));
    expect(acked.acknowledgedBy).toEqual({ id: techId, name: 'Tess Tech' });
    expect(acked.mttaMs).toBe(10 * 60_000);

    const updated = incidentOf(
      await post(`/api/incidents/${id}/updates`, {
        message: 'osTicket container restarted; watching it.',
        status: 'IDENTIFIED',
      }),
    );
    expect(updated.status).toBe('IDENTIFIED');

    await post(`/api/incidents/${id}/updates`, {
      message: 'docker logs: out of memory',
      isPublic: false,
    });

    const resolved = incidentOf(
      await post(`/api/incidents/${id}/resolve`, {
        rootCause: 'osTicket container ran out of memory after a plugin update',
      }),
    );
    expect(resolved).toMatchObject({
      status: 'RESOLVED',
      rootCause: 'osTicket container ran out of memory after a plugin update',
      mttrMs: 10 * 60_000,
      resolvedAt: NOW.toISOString(),
    });
    expect(resolved.updates.map((u) => [u.status, u.isPublic, u.author?.name ?? 'System'])).toEqual(
      [
        ['INVESTIGATING', false, 'System'],
        ['INVESTIGATING', true, 'System'],
        ['IDENTIFIED', true, 'Tess Tech'],
        ['IDENTIFIED', false, 'Tess Tech'],
        ['RESOLVED', true, 'Tess Tech'],
      ],
    );

    // Public updates and the resolve go to Discord; the ack and the internal note don't.
    expect(await discordTitles()).toEqual([
      'Incident update: Help Desk outage',
      'Incident resolved: Help Desk outage',
    ]);
    const logs = await prisma.notificationLog.findMany({ orderBy: { sentAt: 'asc' } });
    expect(logs.map((l) => [l.event, l.ok, l.incidentId])).toEqual([
      ['UPDATED', true, id],
      ['RESOLVED', true, id],
    ]);

    const audit = await prisma.auditLog.findMany({
      where: { entityType: 'incident' },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.map((a) => a.action)).toEqual([
      'incident.acknowledged',
      'incident.updated',
      'incident.updated',
      'incident.resolved',
    ]);
    expect(audit.every((a) => a.userId === techId)).toBe(true);
  });

  it('answers even when Discord is down (alerts never block the request)', async () => {
    fetch.mockRejectedValue(Object.assign(new Error('x'), { code: 'ECONNRESET' }));
    const id = await autoIncident();
    const res = await post(`/api/incidents/${id}/updates`, { message: 'Working on it' });
    expect(res.statusCode).toBe(201);
    await dispatcher.idle();
    const logs = await prisma.notificationLog.findMany();
    expect(logs.map((l) => [l.ok, l.error])).toEqual([
      [false, 'Could not reach Discord (ECONNRESET)'],
      [false, 'Could not reach Discord (ECONNRESET)'],
    ]);
  });
});

describe('POST /api/incidents (manual, US-15)', () => {
  it('opens a MANUAL incident over several services and alerts', async () => {
    const res = await post('/api/incidents', {
      serviceIds: [serviceId, otherServiceId],
      title: 'Shop floor printers not printing',
      impact: 'MINOR',
      message: 'Printing is down on the shop floor. We are looking into it.',
    });
    expect(res.statusCode).toBe(201);
    const incident = incidentOf(res);
    expect(incident).toMatchObject({
      source: 'MANUAL',
      status: 'INVESTIGATING',
      createdBy: { id: techId, name: 'Tess Tech' },
      services: [
        { id: otherServiceId, name: 'Asset Inventory' },
        { id: serviceId, name: 'Help Desk' },
      ],
    });
    expect(incident.updates).toHaveLength(1);
    expect(await discordTitles()).toEqual(['Incident opened: Shop floor printers not printing']);
  });

  it("doesn't change any monitor's status", async () => {
    const monitor = await prisma.monitor.create({
      data: {
        serviceId,
        name: 'osTicket login page',
        type: 'HTTP',
        config: { url: 'http://helpdesk/' },
        status: 'UP',
        consecutiveSuccesses: 4,
      },
    });
    const before = await prisma.monitor.findUniqueOrThrow({ where: { id: monitor.id } });

    const res = await post('/api/incidents', {
      serviceIds: [serviceId],
      title: 'Help desk emails not arriving',
      impact: 'MINOR',
      message: 'New tickets from email are delayed. We are looking into it.',
    });
    expect(res.statusCode).toBe(201);

    expect(await prisma.monitor.findUniqueOrThrow({ where: { id: monitor.id } })).toEqual(before);
    expect(await prisma.statusEvent.count()).toBe(0);
  });

  it('shows validation errors per field', async () => {
    const res = await post('/api/incidents', { serviceIds: [], title: '', impact: 'MINOR' });
    expect(res.statusCode).toBe(400);
    expect(Object.keys(apiErrorSchema.parse(res.json()).error.fields ?? {}).sort()).toEqual([
      'message',
      'serviceIds',
      'title',
    ]);
  });

  it('refuses a service that already has an open incident (409)', async () => {
    await autoIncident();
    const res = await post('/api/incidents', {
      serviceIds: [serviceId],
      title: 'Duplicate',
      impact: 'MINOR',
      message: 'x',
    });
    expect(res.statusCode).toBe(409);
    expect(apiErrorSchema.parse(res.json()).error.message).toMatch(/already has an open incident/);
  });
});

describe('rules enforced by the API', () => {
  it('acknowledging twice is a 409', async () => {
    const id = await autoIncident();
    await post(`/api/incidents/${id}/acknowledge`);
    expect((await post(`/api/incidents/${id}/acknowledge`)).statusCode).toBe(409);
  });

  it('a short root cause is a 400 next to the field', async () => {
    const id = await autoIncident();
    const res = await post(`/api/incidents/${id}/resolve`, { rootCause: 'it broke' });
    expect(res.statusCode).toBe(400);
    expect(apiErrorSchema.parse(res.json()).error.fields).toEqual({
      rootCause: ['Write at least 20 characters'],
    });
  });

  it('a resolved incident only takes internal notes', async () => {
    const id = await autoIncident();
    await post(`/api/incidents/${id}/resolve`, { rootCause: 'x'.repeat(25) });
    expect((await post(`/api/incidents/${id}/updates`, { message: 'hi' })).statusCode).toBe(400);
    const note = await post(`/api/incidents/${id}/updates`, {
      message: 'Post-incident review done',
      isPublic: false,
    });
    expect(note.statusCode).toBe(201);
    expect(
      (await post(`/api/incidents/${id}/resolve`, { rootCause: 'x'.repeat(25) })).statusCode,
    ).toBe(409);
  });

  it('unknown incidents are 404', async () => {
    const missing = '0193a3c4-0000-7000-8000-000000000099';
    expect((await get(`/api/incidents/${missing}`)).statusCode).toBe(404);
    expect((await post(`/api/incidents/${missing}/acknowledge`)).statusCode).toBe(404);
  });

  it('needs a signed-in user and the CSRF header', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/incidents' })).statusCode).toBe(401);
    const id = await autoIncident();
    const noCsrf = await app.inject({
      method: 'POST',
      url: `/api/incidents/${id}/acknowledge`,
      headers: { cookie },
    });
    expect(noCsrf.statusCode).toBe(403);
  });
});

describe('GET /api/incidents', () => {
  it('lists open ones (unacknowledged first) and resolved ones in separate tabs', async () => {
    const acked = await autoIncident(30);
    await prisma.incident.update({
      where: { id: acked },
      data: { acknowledgedAt: minutesAgo(29), title: 'Acked' },
    });
    const fresh = await prisma.incident.create({
      data: {
        title: 'Fresh',
        impact: 'MINOR',
        source: 'MANUAL',
        startedAt: minutesAgo(5),
        services: { create: { serviceId: otherServiceId } },
      },
    });
    await prisma.incident.create({
      data: {
        title: 'Old',
        impact: 'MINOR',
        source: 'AUTO',
        status: 'RESOLVED',
        startedAt: minutesAgo(600),
        resolvedAt: minutesAgo(500),
      },
    });

    const open = incidentListResponseSchema.parse((await get('/api/incidents')).json());
    expect(open.incidents.map((i) => i.title)).toEqual(['Fresh', 'Acked']);
    expect(open.counts).toEqual({ open: 2, resolved: 1 });
    expect(open.incidents[0]?.id).toBe(fresh.id);

    const resolved = incidentListResponseSchema.parse(
      (await get('/api/incidents?state=resolved')).json(),
    );
    expect(resolved.incidents.map((i) => i.title)).toEqual(['Old']);
    expect(resolved.incidents[0]?.mttrMs).toBe(100 * 60_000);
  });
});
