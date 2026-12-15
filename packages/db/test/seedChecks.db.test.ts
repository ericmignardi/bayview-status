import { httpConfigSchema, tcpConfigSchema } from '@bayview/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { SELF_CHECK_SERVICE, createPrismaClient, seedChecks } from '../src/index.js';

const prisma = createPrismaClient(process.env.TEST_DATABASE_URL ?? '');
afterAll(() => prisma.$disconnect());
beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "Monitor", "Service", "ServiceGroup" RESTART IDENTITY CASCADE',
  );
});

const databaseUrl = 'postgresql://bayview:bayview@localhost:5433/bayview_status';

describe('seedChecks', () => {
  it('creates a hidden service with four valid self-check monitors', async () => {
    const result = await seedChecks(prisma, { databaseUrl });
    expect(result.created).toBe(4);

    const service = await prisma.service.findUniqueOrThrow({
      where: { name: SELF_CHECK_SERVICE },
      include: { monitors: { orderBy: { name: 'asc' } }, group: true },
    });
    expect(service.isPublic).toBe(false);
    expect(service.group.name).toBe('Internal');

    const byName = Object.fromEntries(service.monitors.map((m) => [m.name, m]));
    expect(byName['App database (TCP)']?.config).toEqual({ host: 'localhost', port: 5433 });
    expect(byName['Closed port (always DOWN)']?.config).toEqual({ host: '127.0.0.1', port: 1 });
    for (const m of service.monitors) {
      const schema = m.type === 'TCP' ? tcpConfigSchema : httpConfigSchema;
      expect(schema.safeParse(m.config).success).toBe(true);
      expect(m).toMatchObject({
        intervalSec: 20,
        timeoutMs: 5_000,
        enabled: true,
        status: 'PENDING',
      });
    }
  });

  it('is idempotent and leaves edited monitors alone', async () => {
    const first = await seedChecks(prisma, { databaseUrl });
    const edited = first.monitors[0];
    await prisma.monitor.update({ where: { id: edited?.id }, data: { intervalSec: 60 } });

    const second = await seedChecks(prisma, { databaseUrl });
    expect(second.created).toBe(0);
    expect(second.monitors.map((m) => m.id)).toEqual(first.monitors.map((m) => m.id));
    const row = await prisma.monitor.findUniqueOrThrow({ where: { id: edited?.id } });
    expect(row.intervalSec).toBe(60);
  });
});
