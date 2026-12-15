import { publicIncidentResponseSchema } from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp, createTestPrisma, resetDatabase } from './helpers.js';
import {
  NOW,
  daysAgo,
  expectNothingInternal,
  minutesAgo,
  seedPublicFixture,
  type PublicFixture,
} from './publicFixtures.js';

const prisma = createTestPrisma();
let app: FastifyInstance;
let fx: PublicFixture;

beforeAll(async () => {
  app = await buildTestApp(prisma, { now: () => NOW });
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDatabase(prisma);
  fx = await seedPublicFixture(prisma);
});

// No cookie: anyone can read a public incident (US-17).
const get = (id: string) => app.inject({ method: 'GET', url: `/api/public/incidents/${id}` });

describe('GET /api/public/incidents/:id', () => {
  it('returns the public timeline, newest first, signed out', async () => {
    const res = await get(fx.activeIncidentId);
    expect(res.statusCode).toBe(200);
    const { incident } = publicIncidentResponseSchema.parse(res.json());
    expect(incident).toMatchObject({
      id: fx.activeIncidentId,
      title: 'Help Desk outage',
      status: 'INVESTIGATING',
      impact: 'MINOR',
      resolvedAt: null,
      services: ['Help Desk'], // not the hidden "Lab Tools"
    });
    expect(incident.updates).toEqual([
      {
        status: 'IDENTIFIED',
        message: 'We found the cause and are fixing it.',
        createdAt: minutesAgo(10).toISOString(),
      },
      {
        status: 'INVESTIGATING',
        message: "We're aware of a problem with Help Desk and are investigating.",
        createdAt: minutesAgo(30).toISOString(),
      },
    ]);
  });

  it('leaks nothing internal, for an active or a resolved incident', async () => {
    for (const id of [fx.activeIncidentId, fx.resolvedIncidentId]) {
      const res = await get(id);
      expect(res.statusCode).toBe(200);
      expectNothingInternal(res.body);
    }
  });

  it('shows a resolved incident with its start and end', async () => {
    const { incident } = publicIncidentResponseSchema.parse(
      (await get(fx.resolvedIncidentId)).json(),
    );
    expect(incident).toMatchObject({
      status: 'RESOLVED',
      impact: 'MAJOR',
      startedAt: daysAgo(3).toISOString(),
      resolvedAt: new Date(daysAgo(3).getTime() + 47 * 60_000).toISOString(),
    });
    expect(incident.updates[0]?.status).toBe('RESOLVED');
  });

  it.each([
    ['an incident on hidden services only', () => fx.hiddenIncidentId],
    ['an unknown id', () => '0193a3c4-0000-7000-8000-000000000099'],
    ['a malformed id', () => 'not-a-uuid'],
  ])('answers 404 for %s', async (_name, id) => {
    const res = await get(id());
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({
      error: { code: 'NOT_FOUND', message: 'Incident not found' },
    });
    expectNothingInternal(res.body);
  });
});
