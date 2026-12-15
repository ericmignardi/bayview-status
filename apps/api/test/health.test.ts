import { apiErrorSchema, healthResponseSchema } from '@bayview/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildTestApp, createTestPrisma } from './helpers.js';

// No database needed: Prisma only connects on the first query.
const prisma = createTestPrisma();
let app: FastifyInstance;
beforeAll(async () => {
  app = await buildTestApp(prisma);
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

describe('GET /api/health', () => {
  it('returns 200 and a body matching the shared schema', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    const body = healthResponseSchema.parse(res.json());
    expect(body.service).toBe('api');
  });

  it('sends security headers (helmet)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBeDefined();
  });

  it('returns a JSON 404 in the shared error shape for unknown routes', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(res.statusCode).toBe(404);
    expect(apiErrorSchema.parse(res.json()).error.code).toBe('NOT_FOUND');
  });
});
