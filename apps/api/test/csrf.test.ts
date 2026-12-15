import { apiErrorSchema } from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp, createTestPrisma, csrf } from './helpers.js';

// No database needed: every request here is rejected before any query runs.
const prisma = createTestPrisma();
let app: FastifyInstance;
beforeAll(async () => {
  app = await buildTestApp(prisma);
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

describe('CSRF guard', () => {
  it.each(['POST', 'PUT', 'PATCH', 'DELETE'] as const)(
    'rejects %s without X-Requested-With with 403 CSRF',
    async (method) => {
      const res = await app.inject({ method, url: '/api/auth/sign-in', payload: {} });
      expect(res.statusCode).toBe(403);
      expect(apiErrorSchema.parse(res.json()).error.code).toBe('CSRF');
    },
  );

  it('rejects a wrong header value', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in',
      headers: { 'x-requested-with': 'XMLHttpRequest' },
      payload: {},
    });
    expect(res.statusCode).toBe(403);
  });

  it('lets a request with the header through to validation', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in',
      headers: csrf,
      payload: { email: 'not-an-email', password: '' },
    });
    expect(res.statusCode).toBe(400);
    const { error } = apiErrorSchema.parse(res.json());
    expect(error.code).toBe('VALIDATION');
    expect(error.fields?.email).toBeDefined();
    expect(error.fields?.password).toBeDefined();
  });

  it('does not require the header on GET', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
  });
});
