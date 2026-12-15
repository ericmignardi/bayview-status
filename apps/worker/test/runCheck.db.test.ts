import { encryptSecret, type CheckOutcome, type MonitorCheckInput } from '@bayview/core';
import { EVENTS_CHANNEL, workerEventSchema, type WorkerEvent } from '@bayview/shared';
import pg from 'pg';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AlertRequest } from '@bayview/db';
import { runCheck, type RunCheckDeps } from '../src/runCheck.js';
import {
  TEST_DATABASE_URL,
  createMonitor,
  createTestPrisma,
  resetDatabase,
  silentLog,
  testKey,
} from './helpers.js';

const prisma = createTestPrisma();
afterAll(() => prisma.$disconnect());
beforeEach(() => resetDatabase(prisma));

const outcome = (ok: boolean): CheckOutcome => ({
  ok,
  latencyMs: 12,
  message: ok ? 'Port 1 open' : 'Connection refused (ECONNREFUSED)',
  details: { remoteAddress: '127.0.0.1', skipped: undefined },
});

/** Deps whose check returns the given results in order. */
function depsReturning(...results: boolean[]): RunCheckDeps & { check: ReturnType<typeof vi.fn> } {
  const check = vi.fn<(input: MonitorCheckInput) => Promise<CheckOutcome>>();
  for (const ok of results) check.mockResolvedValueOnce(outcome(ok));
  return { prisma, encryptionKey: testKey, log: silentLog, check };
}

describe('runCheck', () => {
  it('stores the result and updates counters without changing status on the first success', async () => {
    const monitor = await createMonitor(prisma);
    const result = await runCheck(monitor, depsReturning(true));
    expect(result).toMatchObject({
      recorded: true,
      from: 'PENDING',
      to: 'PENDING',
      changed: false,
    });

    const rows = await prisma.checkResult.findMany({ where: { monitorId: monitor.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      ok: true,
      latencyMs: 12,
      message: 'Port 1 open',
      details: { remoteAddress: '127.0.0.1' }, // undefined values dropped
    });

    const after = await prisma.monitor.findUniqueOrThrow({ where: { id: monitor.id } });
    expect(after).toMatchObject({
      status: 'PENDING',
      consecutiveSuccesses: 1,
      consecutiveFailures: 0,
    });
    expect(after.lastCheckedAt).toEqual(rows[0]?.checkedAt);
    expect(after.lastStatusChangeAt).toBeNull();
    expect(after.updatedAt).toEqual(monitor.updatedAt); // runtime writes don't count as edits
  });

  it('goes UP → DOWN after failureThreshold failures and back UP, writing StatusEvents', async () => {
    const monitor = await createMonitor(prisma, { status: 'UP' });
    const deps = depsReturning(false, false, true, true);
    const statuses: string[] = [];
    for (let i = 0; i < 4; i++) {
      await runCheck(monitor, deps);
      const row = await prisma.monitor.findUniqueOrThrow({ where: { id: monitor.id } });
      statuses.push(row.status);
    }
    expect(statuses).toEqual(['UP', 'DOWN', 'DOWN', 'UP']);

    const events = await prisma.statusEvent.findMany({
      where: { monitorId: monitor.id },
      orderBy: { at: 'asc' },
    });
    expect(events.map((e) => `${e.fromStatus}→${e.toStatus}`)).toEqual(['UP→DOWN', 'DOWN→UP']);
    const after = await prisma.monitor.findUniqueOrThrow({ where: { id: monitor.id } });
    expect(after.lastStatusChangeAt).toEqual(events[1]?.at);
  });

  it('publishes check.result, monitor.status and incident.changed over NOTIFY', async () => {
    const listener = new pg.Client({ connectionString: TEST_DATABASE_URL });
    await listener.connect();
    const received: WorkerEvent[] = [];
    listener.on('notification', (n) => {
      if (n.channel === EVENTS_CHANNEL && n.payload) {
        received.push(workerEventSchema.parse(JSON.parse(n.payload)));
      }
    });
    await listener.query(`LISTEN ${EVENTS_CHANNEL}`);
    try {
      const monitor = await createMonitor(prisma, { failureThreshold: 1 });
      await runCheck(monitor, depsReturning(false));
      await vi.waitFor(() => expect(received).toHaveLength(3));
      expect(received[0]).toMatchObject({ type: 'check.result', monitorId: monitor.id, ok: false });
      expect(received[1]).toMatchObject({
        type: 'monitor.status',
        monitorId: monitor.id,
        from: 'PENDING',
        to: 'DOWN',
      });
      const incident = await prisma.incident.findFirstOrThrow();
      expect(received[2]).toEqual({ type: 'incident.changed', incidentId: incident.id });
    } finally {
      await listener.end();
    }
  });

  it.each([
    ['paused', { status: 'PAUSED' as const }],
    ['disabled', { enabled: false }],
  ])('discards the result if the monitor was %s while the check ran', async (reason, change) => {
    const monitor = await createMonitor(prisma);
    await prisma.monitor.update({ where: { id: monitor.id }, data: change });
    const result = await runCheck(monitor, depsReturning(false));
    expect(result).toMatchObject({ recorded: false, reason });
    expect(await prisma.checkResult.count()).toBe(0);
  });

  it('discards the result if the monitor was deleted while the check ran', async () => {
    const monitor = await createMonitor(prisma);
    await prisma.monitor.delete({ where: { id: monitor.id } });
    await expect(runCheck(monitor, depsReturning(true))).resolves.toMatchObject({
      recorded: false,
      reason: 'deleted',
    });
  });

  it('decrypts the secret for the driver', async () => {
    const monitor = await createMonitor(prisma, {
      secretEnc: encryptSecret('bind-password-123', testKey),
    });
    const deps = depsReturning(true);
    await runCheck(monitor, deps);
    expect(deps.check).toHaveBeenCalledWith(
      expect.objectContaining({ secret: 'bind-password-123', type: 'TCP', timeoutMs: 2_000 }),
    );
  });

  it('records a failure without running the check when the secret cannot be decrypted', async () => {
    const monitor = await createMonitor(prisma, {
      secretEnc: encryptSecret('bind-password-123', Buffer.alloc(32, 1)), // another key
    });
    const deps = depsReturning(true);
    await runCheck(monitor, deps);
    expect(deps.check).not.toHaveBeenCalled();
    const row = await prisma.checkResult.findFirstOrThrow();
    expect(row.ok).toBe(false);
    expect(row.message).toMatch(/Could not decrypt the saved secret/);
    expect(row.message).not.toContain('bind-password');
  });

  it('runs the real driver by default', async () => {
    const monitor = await createMonitor(prisma); // TCP to 127.0.0.1:1, always closed
    const result = await runCheck(monitor, { prisma, encryptionKey: testKey, log: silentLog });
    expect(result.outcome).toMatchObject({
      ok: false,
      message: 'Connection refused (ECONNREFUSED)',
    });
  });
});

describe('runCheck → incidents (PLAN Phase 4)', () => {
  /** Deps with a fake dispatcher that records the alerts it was given. */
  function withDispatcher(...results: boolean[]) {
    const send = vi.fn<(alerts: readonly AlertRequest[]) => void>();
    return { deps: { ...depsReturning(...results), dispatcher: { send } }, send };
  }

  it('opens an AUTO incident when the service goes down, and alerts after commit', async () => {
    const monitor = await createMonitor(prisma, { status: 'UP' });
    const { deps, send } = withDispatcher(false, false);
    await runCheck(monitor, deps);
    expect(await prisma.incident.count()).toBe(0); // one failure isn't enough
    expect(send).not.toHaveBeenCalled();

    const result = await runCheck(monitor, deps);
    const incident = await prisma.incident.findFirstOrThrow({ include: { updates: true } });
    expect(incident).toMatchObject({
      title: 'Test service outage',
      status: 'INVESTIGATING',
      source: 'AUTO',
      impact: 'MAJOR',
    });
    expect(incident.updates.find((u) => !u.isPublic)?.message).toBe(
      'Automated: Test monitor failing: Connection refused (ECONNREFUSED)',
    );
    expect(result).toMatchObject({ incidents: [{ incidentId: incident.id, action: 'opened' }] });
    expect(send).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ incidentId: incident.id, event: 'OPENED' }),
    ]);
  });

  it('moves the incident to MONITORING on recovery and back to INVESTIGATING on re-failure', async () => {
    const monitor = await createMonitor(prisma, {
      status: 'UP',
      failureThreshold: 1,
      recoveryThreshold: 1,
    });
    const { deps, send } = withDispatcher(false, true, false);
    const statuses: string[] = [];
    for (let i = 0; i < 3; i++) {
      await runCheck(monitor, deps);
      statuses.push((await prisma.incident.findFirstOrThrow()).status);
    }
    expect(statuses).toEqual(['INVESTIGATING', 'MONITORING', 'INVESTIGATING']);
    expect(await prisma.incident.count()).toBe(1);
    expect(send.mock.calls.map(([alerts]) => alerts.map((a) => `${a.event}:${a.status}`))).toEqual([
      ['OPENED:INVESTIGATING'],
      ['UPDATED:MONITORING'],
      ['UPDATED:INVESTIGATING'],
    ]);
  });

  it("doesn't touch incidents when the status doesn't change", async () => {
    const monitor = await createMonitor(prisma, { status: 'UP' });
    const { deps, send } = withDispatcher(true);
    expect(await runCheck(monitor, deps)).toMatchObject({ changed: false, incidents: [] });
    expect(send).not.toHaveBeenCalled();
  });
});
