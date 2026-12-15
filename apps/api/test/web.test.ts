import { apiErrorSchema } from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTestApp, createTestPrisma } from './helpers.js';

// A stand-in for apps/web/dist, so the test doesn't depend on a web build.
const prisma = createTestPrisma();
let dist: string;
let app: FastifyInstance;
let plain: FastifyInstance;

beforeAll(async () => {
  dist = await mkdtemp(join(tmpdir(), 'bayview-web-'));
  await mkdir(join(dist, 'assets'));
  await writeFile(join(dist, 'index.html'), '<!doctype html><title>Bayview Status</title>');
  await writeFile(join(dist, 'assets', 'index-abc123.js'), 'console.log("app")');
  await writeFile(join(dist, 'favicon.svg'), '<svg/>');
  app = await buildTestApp(prisma, { webDistDir: dist });
  plain = await buildTestApp(prisma);
});
afterAll(async () => {
  await Promise.all([app.close(), plain.close()]);
  await prisma.$disconnect();
  await rm(dist, { recursive: true, force: true });
});

const get = (url: string, on = app) => on.inject({ method: 'GET', url });

describe('serving the web build', () => {
  it.each(['/', '/admin', '/admin/incidents/123', '/incidents/abc?x=1'])(
    'answers %s with index.html (React Router shows the page)',
    async (url) => {
      const res = await get(url);
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toMatch(/^text\/html/);
      expect(res.headers['cache-control']).toBe('no-cache');
      expect(res.body).toContain('<title>Bayview Status</title>');
    },
  );

  it('serves hashed assets with a long cache and other files with no-cache', async () => {
    const asset = await get('/assets/index-abc123.js');
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['content-type']).toMatch(/javascript/);
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    const icon = await get('/favicon.svg');
    expect(icon.statusCode).toBe(200);
    expect(icon.headers['cache-control']).toBe('no-cache');
  });

  it('keeps API routes working and unknown /api paths as JSON 404s', async () => {
    expect((await get('/api/health')).statusCode).toBe(200);
    for (const url of ['/api', '/api/nope', '/api/nope?x=1']) {
      const res = await get(url);
      expect(res.statusCode).toBe(404);
      expect(apiErrorSchema.parse(res.json()).error.code).toBe('NOT_FOUND');
    }
  });

  it('only falls back for GET', async () => {
    const res = await app.inject({ method: 'POST', url: '/admin', headers: {} });
    expect(res.statusCode).toBe(404);
  });

  it('allows plain-HTTP assets (no upgrade-insecure-requests in the CSP)', async () => {
    const csp = (await get('/')).headers['content-security-policy'];
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain('upgrade-insecure-requests');
  });

  it("isn't registered when there's no web build (development)", async () => {
    expect((await get('/', plain)).statusCode).toBe(404);
  });
});
