import { hashPassword } from '@bayview/core';
import {
  DEMO_ACCOUNTS,
  DEMO_SEEDED_KEY,
  httpConfigSchema,
  simulatedConfigSchema,
  tcpConfigSchema,
  type Role,
} from '@bayview/shared';
import { z } from 'zod';
import type { PrismaClient } from '../generated/prisma/client.js';
import { seedServices } from './base.js';
import { ensureSelfCheckService } from './checks.js';
import { DEMO_MONITORS, buildDemoPlan, type DemoMonitorKey } from './demoHistory.js';

// The demo seed (US-21): Bayview services with simulated monitors, 90 days of history,
// three past incidents, the demo accounts and two real checks of the app itself.

export class DemoModeRequiredError extends Error {
  constructor() {
    super(
      'The demo seed only runs with DEMO_MODE=true (it creates accounts with public passwords).',
    );
    this.name = 'DemoModeRequiredError';
  }
}

export interface SeedDemoOptions {
  /** Must be true: guards a lab or production database against the demo accounts. */
  demoMode: boolean;
  /** The app's database; its host and port become the real TCP check. */
  databaseUrl: string;
  /** The app's own web UI as the worker reaches it (http://app:3000/ in Docker). */
  selfUrl: string;
  timeZone: string;
  now?: Date;
}

export type SeedDemoResult =
  | { seeded: false; seededAt: string }
  | {
      seeded: true;
      monitors: number;
      dailyUptimeRows: number;
      checkResults: number;
      incidents: number;
    };

/** Simulated monitors are checked every 20 s, so "Simulate outage" shows in about 40 s. */
export const DEMO_INTERVAL_SEC = 20;

const TRANSACTION_TIMEOUT_MS = 120_000;

/**
 * Seeds the demo once. A marker in AppSetting makes later runs a no-op, so `npm run demo`
 * can run it on every start without duplicating history or undoing what a reviewer did.
 */
export async function seedDemo(
  prisma: PrismaClient,
  options: SeedDemoOptions,
): Promise<SeedDemoResult> {
  if (!options.demoMode) throw new DemoModeRequiredError();

  const marker = await prisma.appSetting.findUnique({ where: { key: DEMO_SEEDED_KEY } });
  if (marker) {
    const at = z.iso.datetime().safeParse(marker.value);
    return { seeded: false, seededAt: at.success ? at.data : 'unknown time' };
  }

  const now = options.now ?? new Date();
  const plan = buildDemoPlan({ now, timeZone: options.timeZone });
  // argon2 is slow on purpose; hash before the transaction opens.
  const accounts = await Promise.all(
    DEMO_ACCOUNTS.map(async (a) => ({ ...a, passwordHash: await hashPassword(a.password) })),
  );

  return prisma.$transaction(
    async (tx) => {
      await seedServices(tx);

      const userIds = {} as Record<Role, string>;
      for (const a of accounts) {
        const user = await tx.user.upsert({
          where: { email: a.email },
          create: { email: a.email, name: a.name, role: a.role, passwordHash: a.passwordHash },
          update: {},
        });
        userIds[a.role] = user.id;
      }

      const serviceIds = new Map(
        (await tx.service.findMany({ select: { id: true, name: true } })).map((s) => [
          s.name,
          s.id,
        ]),
      );

      const monitorIds = {} as Record<DemoMonitorKey, string>;
      for (const m of DEMO_MONITORS) {
        const serviceId = serviceIds.get(m.service);
        if (!serviceId) throw new Error(`Service "${m.service}" is missing`);
        const state = plan.monitorState[m.key];
        const row = await tx.monitor.create({
          data: {
            serviceId,
            name: m.name,
            type: 'SIMULATED',
            intervalSec: DEMO_INTERVAL_SEC,
            timeoutMs: 5_000,
            config: simulatedConfigSchema.parse({}),
            // Already healthy, so the dashboard is green straight away.
            status: 'UP',
            consecutiveSuccesses: 2,
            lastCheckedAt: state.lastCheckedAt,
            lastStatusChangeAt: state.lastStatusChangeAt,
          },
        });
        monitorIds[m.key] = row.id;
      }

      // Two real checks of the app itself, under the hidden self-check service.
      const self = await ensureSelfCheckService(tx);
      const db = new URL(options.databaseUrl);
      const realChecks = [
        {
          name: 'App database (TCP)',
          type: 'TCP' as const,
          config: tcpConfigSchema.parse({ host: db.hostname, port: Number(db.port || 5432) }),
        },
        {
          name: 'Web UI (HTTP)',
          type: 'HTTP' as const,
          config: httpConfigSchema.parse({ url: options.selfUrl, keyword: 'Bayview Status' }),
        },
      ];
      for (const check of realChecks) {
        // `db:seed:checks` may have created one with the same name already.
        if (await tx.monitor.findFirst({ where: { serviceId: self.id, name: check.name } })) {
          continue;
        }
        await tx.monitor.create({
          data: { ...check, serviceId: self.id, intervalSec: 30, timeoutMs: 5_000 },
        });
      }

      const dailyUptime = await tx.dailyUptime.createMany({
        data: plan.dailyUptime.map(({ monitorKey, day, ...counts }) => ({
          monitorId: monitorIds[monitorKey],
          day: new Date(`${day}T00:00:00Z`),
          ...counts,
        })),
      });
      const results = await tx.checkResult.createMany({
        data: plan.results.map(({ monitorKey, ...r }) => ({
          monitorId: monitorIds[monitorKey],
          ...r,
          details: { simulated: true },
        })),
      });
      await tx.statusEvent.createMany({
        data: plan.statusEvents.map(({ monitorKey, from, to, at }) => ({
          monitorId: monitorIds[monitorKey],
          fromStatus: from,
          toStatus: to,
          at,
        })),
      });

      for (const i of plan.incidents) {
        const serviceId = serviceIds.get(i.service);
        if (!serviceId) throw new Error(`Service "${i.service}" is missing`);
        await tx.incident.create({
          data: {
            title: i.title,
            status: i.status,
            impact: i.impact,
            source: i.source,
            startedAt: i.startedAt,
            acknowledgedAt: i.acknowledgedAt,
            acknowledgedById: userIds[i.acknowledgedBy],
            resolvedAt: i.resolvedAt,
            rootCause: i.rootCause,
            createdById: i.createdBy ? userIds[i.createdBy] : null,
            services: { create: [{ serviceId }] },
            updates: {
              create: i.updates.map((u) => ({
                status: u.status,
                message: u.message,
                isPublic: u.isPublic,
                authorId: u.author ? userIds[u.author] : null,
                createdAt: u.at,
              })),
            },
          },
        });
      }

      await tx.appSetting.create({ data: { key: DEMO_SEEDED_KEY, value: now.toISOString() } });

      return {
        seeded: true as const,
        monitors: DEMO_MONITORS.length + realChecks.length,
        dailyUptimeRows: dailyUptime.count,
        checkResults: results.count,
        incidents: plan.incidents.length,
      };
    },
    { timeout: TRANSACTION_TIMEOUT_MS },
  );
}
