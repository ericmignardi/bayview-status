import { get, type IncomingMessage } from 'node:http';
import { EVENTS_CHANNEL, type CheckResultEvent } from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  buildTestApp,
  createTestPrisma,
  createUser,
  csrf,
  resetDatabase,
  signInCookie,
  testEnv,
} from './helpers.js';

const prisma = createTestPrisma();
let app: FastifyInstance;
let baseUrl: string;
let cookie: string;

beforeAll(async () => {
  app = await buildTestApp(prisma, { eventsDatabaseUrl: testEnv.DATABASE_URL });
  // A real port: SSE streams never end, so app.inject() can't be used for them.
  baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDatabase(prisma);
  await createUser(prisma, { email: 'admin@bayview.local', role: 'ADMIN' });
  cookie = await signInCookie(app, 'admin@bayview.local');
});

/** An open SSE stream that collects everything it receives. */
interface Stream {
  res: IncomingMessage;
  text: () => string;
  waitFor: (needle: string, timeoutMs?: number) => Promise<void>;
  close: () => void;
}

function openStream(headers: Record<string, string> = { cookie }): Promise<Stream> {
  return new Promise((resolve, reject) => {
    const req = get(`${baseUrl}/api/events`, { headers }, (res) => {
      let buffer = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (buffer += chunk));
      resolve({
        res,
        text: () => buffer,
        waitFor: async (needle, timeoutMs = 5000) => {
          const deadline = Date.now() + timeoutMs;
          while (!buffer.includes(needle)) {
            if (Date.now() > deadline)
              throw new Error(`timed out waiting for ${needle}:\n${buffer}`);
            await new Promise((r) => setTimeout(r, 25));
          }
        },
        close: () => req.destroy(),
      });
    });
    req.on('error', reject);
  });
}

const notify = (payload: string) =>
  prisma.$executeRaw`SELECT pg_notify(${EVENTS_CHANNEL}, ${payload})`;

describe('GET /api/events', () => {
  it('needs a signed-in user', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/events' });
    expect(res.statusCode).toBe(401);
  });

  it('opens an event stream with a retry hint and security headers', async () => {
    const stream = await openStream();
    try {
      expect(stream.res.statusCode).toBe(200);
      expect(stream.res.headers['content-type']).toBe('text/event-stream; charset=utf-8');
      expect(stream.res.headers['cache-control']).toContain('no-cache');
      expect(stream.res.headers['x-content-type-options']).toBe('nosniff'); // from helmet
      await stream.waitFor(': connected');
      expect(stream.text()).toMatch(/^retry: 3000\n/);
    } finally {
      stream.close();
    }
  });

  it('delivers an event after NOTIFY, and ignores payloads that are not events', async () => {
    const stream = await openStream();
    try {
      await stream.waitFor(': connected');
      await notify('not json');
      await notify(JSON.stringify({ type: 'something.else' }));
      const event: CheckResultEvent = {
        type: 'check.result',
        monitorId: '0193a3c4-0000-7000-8000-000000000001',
        ok: false,
        latencyMs: 12,
        checkedAt: new Date().toISOString(),
      };
      await notify(JSON.stringify(event));
      await stream.waitFor('event: check.result');
      expect(stream.text()).toContain(`event: check.result\ndata: ${JSON.stringify(event)}\n\n`);
      expect(stream.text()).not.toContain('something.else');
    } finally {
      stream.close();
    }
  });

  it('forwards config.changed after a staff change through the API', async () => {
    const stream = await openStream();
    try {
      await stream.waitFor(': connected');
      const res = await app.inject({
        method: 'POST',
        url: '/api/service-groups',
        headers: { ...csrf, cookie },
        payload: { name: 'Office Systems' },
      });
      expect(res.statusCode).toBe(201);
      await stream.waitFor('event: config.changed');
    } finally {
      stream.close();
    }
  });

  it('reconnects the listener after its connection drops and tells browsers to resync', async () => {
    const stream = await openStream();
    try {
      await stream.waitFor(': connected');
      await prisma.$queryRaw`
        SELECT pg_terminate_backend(pid)::text FROM pg_stat_activity
        WHERE datname = current_database() AND query = ${`LISTEN ${EVENTS_CHANNEL}`}`;
      await stream.waitFor('event: resync', 8000);

      // And it is listening again.
      await notify(JSON.stringify({ type: 'config.changed', entity: 'monitor', id: null }));
      await stream.waitFor('event: config.changed');
    } finally {
      stream.close();
    }
  }, 15_000);
});
