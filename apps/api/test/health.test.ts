import { healthResponseSchema } from '@bayview/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

const app = buildApp({ logLevel: 'silent' });
afterAll(() => app.close());

describe('GET /api/health', () => {
  it('returns 200 and a body matching the shared schema', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    const body = healthResponseSchema.parse(res.json());
    expect(body.service).toBe('api');
  });

  it('returns 404 for unknown routes', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(res.statusCode).toBe(404);
  });
});
