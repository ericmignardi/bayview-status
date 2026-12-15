import { seedServices } from '@bayview/db';
import {
  DEMO_ACCOUNTS,
  appConfigResponseSchema,
  demoServicesResponseSchema,
  simulatedConfigSchema,
} from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  buildTestApp,
  createTestPrisma,
  createUser,
  csrf,
  resetDatabase,
  signInCookie,
} from './helpers.js';

const prisma = createTestPrisma();
const NOW = new Date('2026-12-15T15:30:00Z');
let demoApp: FastifyInstance;
let plainApp: FastifyInstance;
let adminCookie: string;
let techCookie: string;
let helpDeskId: string;
let internalId: string;

beforeAll(async () => {
  demoApp = await buildTestApp(prisma, { demoMode: true, now: () => NOW });
  plainApp = await buildTestApp(prisma);
});
afterAll(async () => {
  await Promise.all([demoApp.close(), plainApp.close()]);
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDatabase(prisma);
  await createUser(prisma, { email: 'admin@bayview.local', role: 'ADMIN' });
  await createUser(prisma, { email: 'tech@bayview.local' });
  adminCookie = await signInCookie(demoApp, 'admin@bayview.local');
  techCookie = await signInCookie(demoApp, 'tech@bayview.local');

  await seedServices(prisma);
  const helpDesk = await prisma.service.findUniqueOrThrow({ where: { name: 'Help Desk' } });
  helpDeskId = helpDesk.id;
  for (const name of ['osTicket login page', 'osTicket API']) {
    await prisma.monitor.create({
      data: {
        serviceId: helpDesk.id,
        name,
        type: 'SIMULATED',
        status: 'UP',
        config: { failureProbability: 0.25, forcedOutage: false },
      },
    });
  }
  // A real check on the same service must never be touched.
  await prisma.monitor.create({
    data: {
      serviceId: helpDesk.id,
      name: 'Real HTTP',
      type: 'HTTP',
      config: { url: 'http://x/' },
    },
  });
  const group = await prisma.serviceGroup.create({ data: { name: 'Internal', sortOrder: 99 } });
  const internal = await prisma.service.create({
    data: { name: 'Self', groupId: group.id, isPublic: false },
  });
  internalId = internal.id;
  await prisma.monitor.create({
    data: { serviceId: internal.id, name: 'DB', type: 'TCP', config: { host: 'db', port: 5432 } },
  });
});

const call = (
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  cookie = adminCookie,
  app = demoApp,
) => app.inject({ method, url, headers: { ...csrf, cookie } });

const simulatedConfigs = async () =>
  (
    await prisma.monitor.findMany({
      where: { serviceId: helpDeskId, type: 'SIMULATED' },
      orderBy: { name: 'asc' },
    })
  ).map((m) => simulatedConfigSchema.parse(m.config));

describe('GET /api/public/config', () => {
  it('shows the demo accounts in demo mode, without signing in', async () => {
    const res = await demoApp.inject({ method: 'GET', url: '/api/public/config' });
    expect(res.statusCode).toBe(200);
    const body = appConfigResponseSchema.parse(res.json());
    expect(body.demoMode).toBe(true);
    expect(body.demoAccounts).toEqual(
      DEMO_ACCOUNTS.map(({ role, email, password }) => ({ role, email, password })),
    );
  });

  it('says only demoMode: false outside demo mode', async () => {
    const res = await plainApp.inject({ method: 'GET', url: '/api/public/config' });
    expect(res.json()).toEqual({ demoMode: false });
    expect(res.body).not.toContain('demo-admin');
  });
});

describe('demo controls', () => {
  it("don't exist outside demo mode", async () => {
    const cookie = await signInCookie(plainApp, 'admin@bayview.local');
    for (const [method, url] of [
      ['GET', '/api/demo/services'],
      ['POST', `/api/demo/services/${helpDeskId}/outage`],
      ['DELETE', `/api/demo/services/${helpDeskId}/outage`],
    ] as const) {
      expect((await call(method, url, cookie, plainApp)).statusCode).toBe(404);
    }
  });

  it('are for admins only', async () => {
    expect((await call('GET', '/api/demo/services', techCookie)).statusCode).toBe(403);
    expect(
      (await call('POST', `/api/demo/services/${helpDeskId}/outage`, techCookie)).statusCode,
    ).toBe(403);
    expect((await call('GET', '/api/demo/services', '')).statusCode).toBe(401);
  });

  it('need the CSRF header to change anything', async () => {
    const res = await demoApp.inject({
      method: 'POST',
      url: `/api/demo/services/${helpDeskId}/outage`,
      headers: { cookie: adminCookie },
    });
    expect(res.statusCode).toBe(403);
    expect((await simulatedConfigs()).every((c) => !c.forcedOutage)).toBe(true);
  });

  it('simulate and end an outage on simulated monitors only, with audit rows', async () => {
    expect((await call('POST', `/api/demo/services/${helpDeskId}/outage`)).statusCode).toBe(204);
    // forcedOutage flips; the failure probability is kept.
    expect(await simulatedConfigs()).toEqual([
      { failureProbability: 0.25, forcedOutage: true },
      { failureProbability: 0.25, forcedOutage: true },
    ]);
    const real = await prisma.monitor.findFirstOrThrow({ where: { name: 'Real HTTP' } });
    expect(real.config).toEqual({ url: 'http://x/' });

    let list = demoServicesResponseSchema.parse((await call('GET', '/api/demo/services')).json());
    expect(list.services.find((s) => s.id === helpDeskId)).toMatchObject({
      outageActive: true,
      outageStartedAt: NOW.toISOString(),
      simulatedMonitors: 2,
      realMonitors: 1,
    });

    expect((await call('DELETE', `/api/demo/services/${helpDeskId}/outage`)).statusCode).toBe(204);
    expect((await simulatedConfigs()).every((c) => !c.forcedOutage)).toBe(true);
    list = demoServicesResponseSchema.parse((await call('GET', '/api/demo/services')).json());
    expect(list.services.find((s) => s.id === helpDeskId)).toMatchObject({
      outageActive: false,
      outageStartedAt: null,
    });

    const audit = await prisma.auditLog.findMany({
      where: { action: { startsWith: 'demo.' } },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.map((a) => [a.action, a.entityType, a.entityId])).toEqual([
      ['demo.outage_started', 'service', helpDeskId],
      ['demo.outage_ended', 'service', helpDeskId],
    ]);
  });

  it('lists every service in order, with its open incident', async () => {
    const incident = await prisma.incident.create({
      data: {
        title: 'Help Desk outage',
        impact: 'MAJOR',
        source: 'AUTO',
        services: { create: [{ serviceId: helpDeskId }] },
      },
    });
    const list = demoServicesResponseSchema.parse((await call('GET', '/api/demo/services')).json());
    expect(list.services.map((s) => s.name)).toEqual([
      'Sign-in & Accounts',
      'Network & DNS',
      'Help Desk',
      'Asset Management',
      'Remote Access (VPN)',
      'Self',
    ]);
    expect(list.services.find((s) => s.id === helpDeskId)?.openIncident).toEqual({
      id: incident.id,
      title: 'Help Desk outage',
      status: 'INVESTIGATING',
    });
  });

  it('refuse services with only real checks, and unknown or malformed ids', async () => {
    expect((await call('POST', `/api/demo/services/${internalId}/outage`)).statusCode).toBe(409);
    expect(
      (await call('POST', '/api/demo/services/0190a0c4-0000-7000-8000-000000000000/outage'))
        .statusCode,
    ).toBe(404);
    expect((await call('POST', '/api/demo/services/not-a-uuid/outage')).statusCode).toBe(400);
  });
});
