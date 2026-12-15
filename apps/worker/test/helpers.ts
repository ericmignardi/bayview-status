import { createPrismaClient, type Monitor, type Prisma, type PrismaClient } from '@bayview/db';
import { pino } from 'pino';

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
export const testKey = Buffer.alloc(32, 7);
export const silentLog = pino({ level: 'silent' });

export function createTestPrisma(): PrismaClient {
  return createPrismaClient(TEST_DATABASE_URL);
}

/** Empties every table (keeps the migrations table). */
export async function resetDatabase(prisma: PrismaClient): Promise<void> {
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (rows.length === 0) return;
  const tables = rows.map((r) => `"public"."${r.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
}

/** A group, a service and one monitor (TCP to a closed port unless overridden). */
export async function createMonitor(
  prisma: PrismaClient,
  data: Partial<Prisma.MonitorUncheckedCreateInput> = {},
): Promise<Monitor> {
  const group = await prisma.serviceGroup.upsert({
    where: { name: 'Test group' },
    create: { name: 'Test group' },
    update: {},
  });
  const service = await prisma.service.upsert({
    where: { name: 'Test service' },
    create: { name: 'Test service', groupId: group.id },
    update: {},
  });
  return prisma.monitor.create({
    data: {
      serviceId: service.id,
      name: 'Test monitor',
      type: 'TCP',
      config: { host: '127.0.0.1', port: 1 },
      intervalSec: 20,
      timeoutMs: 2_000,
      ...data,
    },
  });
}
