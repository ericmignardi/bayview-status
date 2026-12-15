import { verifyPassword } from '@bayview/core';
import { DEMO_ACCOUNTS, DEMO_SEEDED_KEY } from '@bayview/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DEMO_MONITORS,
  DemoModeRequiredError,
  SELF_CHECK_SERVICE,
  createPrismaClient,
  seedChecks,
  seedDemo,
} from '../src/index.js';

const prisma = createPrismaClient(process.env.TEST_DATABASE_URL ?? '');
afterAll(() => prisma.$disconnect());
beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "User", "Session", "Monitor", "Service", "ServiceGroup", "Incident", "AuditLog", "AppSetting" RESTART IDENTITY CASCADE',
  );
});

const options = {
  demoMode: true,
  databaseUrl: 'postgresql://bayview:bayview@db:5432/bayview_status',
  selfUrl: 'http://app:3000/',
  timeZone: 'America/Toronto',
  now: new Date('2026-12-15T15:30:00Z'),
};

describe('seedDemo', () => {
  it('refuses to run outside demo mode and writes nothing', async () => {
    await expect(seedDemo(prisma, { ...options, demoMode: false })).rejects.toBeInstanceOf(
      DemoModeRequiredError,
    );
    expect(await prisma.user.count()).toBe(0);
    expect(await prisma.monitor.count()).toBe(0);
  });

  it('creates the demo accounts with their published passwords', async () => {
    await seedDemo(prisma, options);
    for (const account of DEMO_ACCOUNTS) {
      const user = await prisma.user.findUniqueOrThrow({ where: { email: account.email } });
      expect(user.role).toBe(account.role);
      await expect(verifyPassword(user.passwordHash, account.password)).resolves.toBe(true);
    }
  });

  it('creates healthy simulated monitors and two real checks on a hidden service', async () => {
    const result = await seedDemo(prisma, options);
    expect(result).toMatchObject({
      seeded: true,
      monitors: DEMO_MONITORS.length + 2,
      incidents: 3,
    });

    const simulated = await prisma.monitor.findMany({
      where: { type: 'SIMULATED' },
      include: { service: true },
    });
    expect(simulated).toHaveLength(DEMO_MONITORS.length);
    for (const m of simulated) {
      expect(m).toMatchObject({
        status: 'UP',
        intervalSec: 20,
        enabled: true,
        config: { failureProbability: 0, forcedOutage: false },
      });
      expect(m.service.isPublic).toBe(true);
    }

    const real = await prisma.monitor.findMany({
      where: { type: { not: 'SIMULATED' } },
      include: { service: true },
      orderBy: { name: 'asc' },
    });
    expect(real.map((m) => [m.name, m.type, m.config])).toEqual([
      ['App database (TCP)', 'TCP', { host: 'db', port: 5432 }],
      [
        'Web UI (HTTP)',
        'HTTP',
        expect.objectContaining({ url: 'http://app:3000/', keyword: 'Bayview Status' }),
      ],
    ]);
    for (const m of real) {
      expect(m.service).toMatchObject({ name: SELF_CHECK_SERVICE, isPublic: false });
      expect(m.status).toBe('PENDING');
    }
  });

  it('stores the history and incidents with their people', async () => {
    await seedDemo(prisma, options);
    expect(await prisma.dailyUptime.count()).toBe(DEMO_MONITORS.length * 90);
    expect(await prisma.checkResult.count()).toBeGreaterThan(0);

    const incidents = await prisma.incident.findMany({
      include: { services: { include: { service: true } }, updates: true, acknowledgedBy: true },
      orderBy: { startedAt: 'asc' },
    });
    expect(incidents.map((i) => [i.title, i.status, i.source])).toEqual([
      ["Some staff can't open shared drives", 'RESOLVED', 'MANUAL'],
      ['Remote Access (VPN) outage', 'RESOLVED', 'AUTO'],
      ['Help Desk outage', 'RESOLVED', 'AUTO'],
    ]);
    for (const i of incidents) {
      expect(i.services).toHaveLength(1);
      expect(i.acknowledgedBy?.email).toMatch(/@demo\.local$/);
      expect(i.updates.some((u) => u.authorId !== null)).toBe(true);
    }
    const manual = incidents[0];
    expect(manual?.createdById).not.toBeNull();
  });

  it('runs only once', async () => {
    await seedDemo(prisma, options);
    const counts = async () => [
      await prisma.monitor.count(),
      await prisma.incident.count(),
      await prisma.dailyUptime.count(),
    ];
    const before = await counts();
    const second = await seedDemo(prisma, options);
    expect(second).toEqual({ seeded: false, seededAt: options.now.toISOString() });
    expect(await counts()).toEqual(before);
    expect(await prisma.appSetting.count({ where: { key: DEMO_SEEDED_KEY } })).toBe(1);
  });

  it("doesn't duplicate a self-check that db:seed:checks already made", async () => {
    await seedChecks(prisma, { databaseUrl: options.databaseUrl });
    await seedDemo(prisma, options);
    expect(await prisma.monitor.count({ where: { name: 'App database (TCP)' } })).toBe(1);
  });
});
