import { auditListResponseSchema } from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  buildTestApp,
  createTestPrisma,
  createUser,
  csrf,
  resetDatabase,
  signIn,
  signInCookie,
} from './helpers.js';

const prisma = createTestPrisma();
let app: FastifyInstance;
let adminId: string;
let techId: string;
let adminCookie: string;

beforeAll(async () => {
  app = await buildTestApp(prisma);
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDatabase(prisma);
  adminId = (await createUser(prisma, { email: 'admin@bayview.local', role: 'ADMIN' })).id;
  techId = (await createUser(prisma, { email: 'tech@bayview.local' })).id;
  adminCookie = await signInCookie(app, 'admin@bayview.local'); // auth.sign_in (admin)
  await signInCookie(app, 'tech@bayview.local'); // auth.sign_in (tech)
  await signIn(app, 'tech@bayview.local', 'wrong-password-123'); // auth.sign_in_failed
  await app.inject({
    method: 'POST',
    url: `/api/users/${techId}/disable`,
    headers: { ...csrf, cookie: adminCookie },
  }); // user.disabled (by admin)
});

const list = async (query = '') => {
  const res = await app.inject({
    method: 'GET',
    url: `/api/audit${query}`,
    headers: { cookie: adminCookie },
  });
  expect(res.statusCode).toBe(200);
  return auditListResponseSchema.parse(res.json());
};

describe('GET /api/audit', () => {
  it('lists every action newest first, with the actor', async () => {
    const page = await list();
    expect(page.total).toBe(4);
    expect(page.entries.map((e) => e.action)).toEqual([
      'user.disabled',
      'auth.sign_in_failed',
      'auth.sign_in',
      'auth.sign_in',
    ]);
    expect(page.entries[0]).toMatchObject({
      entityType: 'user',
      entityId: techId,
      ip: '127.0.0.1',
      user: { id: adminId, email: 'admin@bayview.local' },
    });
    expect(page.entries[1]?.user).toBeNull();
  });

  it('filters by user and by action', async () => {
    const byAdmin = await list(`?userId=${adminId}`);
    expect(byAdmin.entries.map((e) => e.action)).toEqual(['user.disabled', 'auth.sign_in']);

    const failed = await list('?action=auth.sign_in_failed');
    expect(failed.total).toBe(1);
    expect(failed.entries[0]?.details).toEqual({
      email: 'tech@bayview.local',
      reason: 'wrong_password',
    });
  });

  it('paginates', async () => {
    const first = await list('?pageSize=3&page=1');
    const second = await list('?pageSize=3&page=2');
    expect(first).toMatchObject({ page: 1, pageSize: 3, total: 4 });
    expect(first.entries).toHaveLength(3);
    expect(second.entries).toHaveLength(1);
    const ids = new Set([...first.entries, ...second.entries].map((e) => e.id));
    expect(ids.size).toBe(4);
  });

  it('rejects unknown actions and oversized pages', async () => {
    for (const q of ['?action=user.deleted', '?pageSize=1000', '?userId=nope']) {
      const res = await app.inject({
        method: 'GET',
        url: `/api/audit${q}`,
        headers: { cookie: adminCookie },
      });
      expect(res.statusCode, q).toBe(400);
    }
  });

  it('is read-only: there is no way to change or delete entries', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      const res = await app.inject({
        method,
        url: '/api/audit',
        headers: { ...csrf, cookie: adminCookie },
      });
      expect(res.statusCode).toBe(404);
    }
    expect(await prisma.auditLog.count()).toBe(4);
  });
});
