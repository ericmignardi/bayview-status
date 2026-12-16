import { apiErrorSchema } from '@bayview/shared';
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
let targetId: string;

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
  await createUser(prisma, { email: 'tech@bayview.local', role: 'TECHNICIAN' });
  targetId = (await createUser(prisma, { email: 'other@bayview.local' })).id;
});

/** Every admin-only endpoint added in Phase 1. */
const adminRoutes = () =>
  [
    { method: 'GET', url: '/api/users' },
    {
      method: 'POST',
      url: '/api/users',
      payload: { name: 'X', email: 'x@bayview.local', role: 'ADMIN', password: 'long-enough-pass' },
    },
    { method: 'POST', url: `/api/users/${targetId}/disable` },
    { method: 'POST', url: `/api/users/${targetId}/enable` },
    {
      method: 'POST',
      url: `/api/users/${targetId}/reset-password`,
      payload: { password: 'long-enough-pass' },
    },
    { method: 'GET', url: '/api/audit' },
  ] as const;

describe('role-based access', () => {
  it('a technician gets 403 FORBIDDEN on every admin route and changes nothing', async () => {
    const cookie = await signInCookie(app, 'tech@bayview.local');
    for (const route of adminRoutes()) {
      const res = await app.inject({ ...route, headers: { ...csrf, cookie } });
      expect(res.statusCode, `${route.method} ${route.url}`).toBe(403);
      expect(apiErrorSchema.parse(res.json()).error.code).toBe('FORBIDDEN');
    }
    expect(await prisma.user.count()).toBe(3);
    const other = await prisma.user.findUniqueOrThrow({ where: { id: targetId } });
    expect(other.isActive).toBe(true);
  });

  it('an anonymous request gets 401 UNAUTHENTICATED', async () => {
    for (const route of adminRoutes()) {
      const res = await app.inject({ ...route, headers: csrf });
      expect(res.statusCode, `${route.method} ${route.url}`).toBe(401);
    }
  });

  it('an admin is allowed through', async () => {
    const cookie = await signInCookie(app, 'admin@bayview.local');
    for (const route of adminRoutes()) {
      const res = await app.inject({ ...route, headers: { ...csrf, cookie } });
      expect(res.statusCode, `${route.method} ${route.url}`).toBeLessThan(300);
    }
  });

  it('a technician can still use their own session endpoints', async () => {
    const cookie = await signInCookie(app, 'tech@bayview.local');
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(me.statusCode).toBe(200);
  });
});

/**
 * Every other admin-only endpoint (Phases 3 to 4): monitors, services and groups,
 * notification channels. The guard runs before the handler, so placeholder ids and empty
 * bodies are enough; a technician must be refused before anything is looked up.
 * Demo routes are covered in demo.db.test.ts (they only exist in demo mode).
 */
const ID = '00000000-0000-4000-8000-000000000000';
const laterAdminRoutes = [
  { method: 'POST', url: '/api/monitors' },
  { method: 'PUT', url: `/api/monitors/${ID}` },
  { method: 'POST', url: `/api/monitors/${ID}/pause` },
  { method: 'POST', url: `/api/monitors/${ID}/resume` },
  { method: 'DELETE', url: `/api/monitors/${ID}` },
  { method: 'POST', url: '/api/monitors/test' },
  { method: 'POST', url: '/api/service-groups' },
  { method: 'PUT', url: `/api/service-groups/${ID}` },
  { method: 'DELETE', url: `/api/service-groups/${ID}` },
  { method: 'POST', url: '/api/service-groups/reorder' },
  { method: 'POST', url: `/api/service-groups/${ID}/services/reorder` },
  { method: 'POST', url: '/api/services' },
  { method: 'PUT', url: `/api/services/${ID}` },
  { method: 'DELETE', url: `/api/services/${ID}` },
  { method: 'GET', url: '/api/notifications/channels' },
  { method: 'POST', url: '/api/notifications/channels' },
  { method: 'PUT', url: `/api/notifications/channels/${ID}` },
  { method: 'DELETE', url: `/api/notifications/channels/${ID}` },
  { method: 'POST', url: `/api/notifications/channels/${ID}/test` },
  { method: 'GET', url: '/api/notifications/log' },
] as const;

describe('role-based access: later admin routes', () => {
  it('a technician gets 403 FORBIDDEN on every one', async () => {
    const cookie = await signInCookie(app, 'tech@bayview.local');
    for (const route of laterAdminRoutes) {
      const res = await app.inject({ ...route, payload: {}, headers: { ...csrf, cookie } });
      expect(res.statusCode, `${route.method} ${route.url}`).toBe(403);
      expect(apiErrorSchema.parse(res.json()).error.code).toBe('FORBIDDEN');
    }
  });

  it('an anonymous request gets 401 on every one', async () => {
    for (const route of laterAdminRoutes) {
      const res = await app.inject({ ...route, payload: {}, headers: csrf });
      expect(res.statusCode, `${route.method} ${route.url}`).toBe(401);
    }
  });
});
