import { httpConfigSchema, tcpConfigSchema } from '@bayview/shared';
import type { PrismaClient } from '../generated/prisma/client.js';

// Self-check monitors for trying the check engine locally (PLAN Phase 2 "done when").
// They live under a non-public service so they never appear on the status page, and they
// are kept out of `db:seed` so lab mode doesn't get test monitors.

export const SELF_CHECK_GROUP = 'Internal';
export const SELF_CHECK_SERVICE = 'Bayview Status (self-checks)';
/** Port used by `npm run target` (scripts/test-target.mjs). */
export const TEST_TARGET_PORT = 8089;

export interface SeedChecksResult {
  created: number;
  monitors: { id: string; name: string; type: string }[];
}

/** The self-check monitors; the Postgres one points at wherever DATABASE_URL points. */
export function selfCheckMonitors(databaseUrl: string) {
  const db = new URL(databaseUrl);
  return [
    {
      name: 'App database (TCP)',
      type: 'TCP' as const,
      config: tcpConfigSchema.parse({ host: db.hostname, port: Number(db.port || 5432) }),
    },
    {
      name: 'example.com (HTTPS)',
      type: 'HTTP' as const,
      config: httpConfigSchema.parse({ url: 'https://example.com/' }),
    },
    {
      name: 'Closed port (always DOWN)',
      type: 'TCP' as const,
      config: tcpConfigSchema.parse({ host: '127.0.0.1', port: 1 }),
    },
    {
      name: 'Test target (HTTP)',
      type: 'HTTP' as const,
      config: httpConfigSchema.parse({
        url: `http://127.0.0.1:${TEST_TARGET_PORT}/`,
        keyword: 'Bayview test target',
      }),
    },
  ];
}

/**
 * Idempotent: creates the Internal group, the hidden self-check service and any missing
 * monitor (matched by name). Never changes monitors that already exist.
 */
export async function seedChecks(
  prisma: PrismaClient,
  options: { databaseUrl: string },
): Promise<SeedChecksResult> {
  const service = await ensureSelfCheckService(prisma);

  let created = 0;
  const monitors: SeedChecksResult['monitors'] = [];
  for (const m of selfCheckMonitors(options.databaseUrl)) {
    let row = await prisma.monitor.findFirst({ where: { serviceId: service.id, name: m.name } });
    if (!row) {
      row = await prisma.monitor.create({
        data: { ...m, serviceId: service.id, intervalSec: 20, timeoutMs: 5_000 },
      });
      created++;
    }
    monitors.push({ id: row.id, name: row.name, type: row.type });
  }
  return { created, monitors };
}

/** The hidden Internal group and self-check service (also used by the demo seed). */
export async function ensureSelfCheckService(
  prisma: Pick<PrismaClient, 'serviceGroup' | 'service'>,
): Promise<{ id: string }> {
  const group = await prisma.serviceGroup.upsert({
    where: { name: SELF_CHECK_GROUP },
    create: { name: SELF_CHECK_GROUP, sortOrder: 99 },
    update: {},
  });
  return prisma.service.upsert({
    where: { name: SELF_CHECK_SERVICE },
    create: {
      name: SELF_CHECK_SERVICE,
      description: 'Checks the status app runs on itself. Not shown on the status page.',
      groupId: group.id,
      isPublic: false,
    },
    update: {},
    select: { id: true },
  });
}
