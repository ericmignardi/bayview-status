import {
  apiErrorSchema,
  serviceGroupResponseSchema,
  serviceListResponseSchema,
  serviceResponseSchema,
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
let app: FastifyInstance;
let adminCookie: string;
let techCookie: string;

beforeAll(async () => {
  app = await buildTestApp(prisma);
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDatabase(prisma);
  await createUser(prisma, { email: 'admin@bayview.local', role: 'ADMIN' });
  await createUser(prisma, { email: 'tech@bayview.local' });
  adminCookie = await signInCookie(app, 'admin@bayview.local');
  techCookie = await signInCookie(app, 'tech@bayview.local');
});

const call = (
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
  cookie = adminCookie,
) => app.inject({ method, url, headers: { ...csrf, cookie }, ...(payload ? { payload } : {}) });

async function createGroup(name: string) {
  const res = await call('POST', '/api/service-groups', { name });
  expect(res.statusCode).toBe(201);
  return serviceGroupResponseSchema.parse(res.json()).group;
}

async function createService(groupId: string, name: string) {
  const res = await call('POST', '/api/services', { groupId, name });
  expect(res.statusCode).toBe(201);
  return serviceResponseSchema.parse(res.json()).service;
}

async function list() {
  const res = await call('GET', '/api/services', undefined, techCookie);
  expect(res.statusCode).toBe(200);
  return serviceListResponseSchema.parse(res.json()).groups;
}

describe('services and groups', () => {
  it('creates groups and services in order, readable by technicians', async () => {
    const office = await createGroup('Office Systems');
    const remote = await createGroup('Remote Access');
    await createService(office.id, 'Help Desk');
    await createService(office.id, 'Asset Management');
    await createService(remote.id, 'VPN');

    const groups = await list();
    expect(groups.map((g) => [g.name, g.services.map((s) => s.name)])).toEqual([
      ['Office Systems', ['Help Desk', 'Asset Management']],
      ['Remote Access', ['VPN']],
    ]);
    expect(groups[0]?.services[0]).toMatchObject({
      isPublic: true,
      description: '',
      monitorCount: 0,
    });

    const audit = await prisma.auditLog.findMany({ orderBy: { createdAt: 'asc' } });
    expect(audit.map((a) => a.action)).toContain('service.created');
  });

  it('only lets admins make changes', async () => {
    const res = await call('POST', '/api/service-groups', { name: 'X' }, techCookie);
    expect(res.statusCode).toBe(403);
  });

  it('rejects invalid input and duplicate names next to the field', async () => {
    const bad = await call('POST', '/api/services', { groupId: 'nope', name: '' });
    expect(bad.statusCode).toBe(400);
    expect(Object.keys(apiErrorSchema.parse(bad.json()).error.fields ?? {}).sort()).toEqual([
      'groupId',
      'name',
    ]);

    await createGroup('Office Systems');
    const dup = await call('POST', '/api/service-groups', { name: 'Office Systems' });
    expect(dup.statusCode).toBe(409);
    expect(apiErrorSchema.parse(dup.json()).error.fields?.name).toBeDefined();
  });

  it('edits a service, moving it to the end of another group', async () => {
    const a = await createGroup('A');
    const b = await createGroup('B');
    const s = await createService(a.id, 'Mail');
    await createService(b.id, 'Existing');

    const res = await call('PUT', `/api/services/${s.id}`, {
      groupId: b.id,
      name: 'Email',
      description: 'Outlook and webmail',
      isPublic: false,
    });
    expect(res.statusCode).toBe(200);
    expect(serviceResponseSchema.parse(res.json()).service).toMatchObject({
      groupId: b.id,
      name: 'Email',
      isPublic: false,
      sortOrder: 1,
    });
  });

  it('reorders groups and services, and refuses a stale list', async () => {
    const a = await createGroup('A');
    const b = await createGroup('B');
    const s1 = await createService(a.id, 'One');
    const s2 = await createService(a.id, 'Two');

    expect(
      (await call('POST', '/api/service-groups/reorder', { ids: [b.id, a.id] })).statusCode,
    ).toBe(204);
    expect(
      (await call('POST', `/api/service-groups/${a.id}/services/reorder`, { ids: [s2.id, s1.id] }))
        .statusCode,
    ).toBe(204);

    const groups = await list();
    expect(groups.map((g) => g.name)).toEqual(['B', 'A']);
    expect(groups[1]?.services.map((s) => s.name)).toEqual(['Two', 'One']);

    const stale = await call('POST', '/api/service-groups/reorder', { ids: [a.id] });
    expect(stale.statusCode).toBe(409);
  });

  it('refuses to delete a service with monitors, or a group with services (US-18)', async () => {
    const g = await createGroup('G');
    const s = await createService(g.id, 'S');
    await prisma.monitor.create({
      data: { serviceId: s.id, name: 'm', type: 'TCP', config: { host: 'x', port: 1 } },
    });

    const blocked = await call('DELETE', `/api/services/${s.id}`);
    expect(blocked.statusCode).toBe(409);
    expect(apiErrorSchema.parse(blocked.json()).error.message).toMatch(/1 monitor\b/);
    expect((await call('DELETE', `/api/service-groups/${g.id}`)).statusCode).toBe(409);

    await prisma.monitor.deleteMany();
    expect((await call('DELETE', `/api/services/${s.id}`)).statusCode).toBe(204);
    expect((await call('DELETE', `/api/service-groups/${g.id}`)).statusCode).toBe(204);
    expect(await list()).toEqual([]);
  });

  it('returns 404 for an unknown id', async () => {
    const res = await call('DELETE', '/api/services/0193a3c4-0000-7000-8000-000000000999');
    expect(res.statusCode).toBe(404);
  });
});
