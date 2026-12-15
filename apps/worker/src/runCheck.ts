import {
  applyResult,
  decryptSecret,
  runMonitorCheck,
  type CheckDetails,
  type CheckOutcome,
  type MonitorCheckInput,
} from '@bayview/core';
import type { Monitor, Prisma, PrismaClient } from '@bayview/db';
import {
  EVENTS_CHANNEL,
  type CheckResultEvent,
  type MonitorStatus,
  type MonitorStatusEvent,
} from '@bayview/shared';
import type { Logger } from 'pino';

/** What the scheduler hands to runCheck: the monitor as loaded (config + secret). */
export type MonitorToCheck = Pick<
  Monitor,
  'id' | 'name' | 'type' | 'config' | 'secretEnc' | 'timeoutMs'
>;

export interface RunCheckDeps {
  prisma: PrismaClient;
  encryptionKey: Buffer;
  log: Logger;
  /** Swappable for tests; defaults to the real drivers. */
  check?: (input: MonitorCheckInput) => Promise<CheckOutcome>;
  now?: () => Date;
}

export type RunCheckResult =
  | { recorded: false; reason: 'deleted' | 'paused' | 'disabled'; outcome: CheckOutcome }
  | {
      recorded: true;
      outcome: CheckOutcome;
      from: MonitorStatus;
      to: MonitorStatus;
      changed: boolean;
    };

interface LockedMonitorRow {
  status: MonitorStatus;
  enabled: boolean;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  failureThreshold: number;
  recoveryThreshold: number;
}

/**
 * Runs one check and records it (PLAN §1 "flow of one check", steps 1–4):
 *   driver → CheckResult → state machine → Monitor + StatusEvent → NOTIFY.
 * The network check runs outside any transaction; the writes run in one transaction that
 * locks the monitor row, so a pause from the UI can't be overwritten by a stale result.
 * NOTIFY inside the transaction is only delivered on commit.
 */
export async function runCheck(
  monitor: MonitorToCheck,
  deps: RunCheckDeps,
): Promise<RunCheckResult> {
  const now = deps.now ?? (() => new Date());
  const outcome = await performCheck(monitor, deps.encryptionKey, deps.check);
  const checkedAt = now();

  const result = await deps.prisma.$transaction(async (tx): Promise<RunCheckResult> => {
    const [row] = await tx.$queryRaw<LockedMonitorRow[]>`
      SELECT status, enabled, "consecutiveFailures", "consecutiveSuccesses",
             "failureThreshold", "recoveryThreshold"
      FROM "Monitor" WHERE id = ${monitor.id}::uuid FOR UPDATE`;
    // Deleted, paused or disabled while the check was running: drop the result.
    if (!row) return { recorded: false, reason: 'deleted', outcome };
    if (row.status === 'PAUSED') return { recorded: false, reason: 'paused', outcome };
    if (!row.enabled) return { recorded: false, reason: 'disabled', outcome };

    await tx.checkResult.create({
      data: {
        monitorId: monitor.id,
        checkedAt,
        ok: outcome.ok,
        latencyMs: outcome.latencyMs,
        message: outcome.message,
        details: toJson(outcome.details),
      },
    });

    const t = applyResult(row, outcome);
    // Raw SQL on purpose: Prisma's @updatedAt would bump updatedAt on every check, and the
    // scheduler reads updatedAt as "an admin edited this monitor".
    await tx.$executeRaw`
      UPDATE "Monitor" SET
        status = ${t.nextStatus}::"MonitorStatus",
        "consecutiveFailures" = ${t.consecutiveFailures},
        "consecutiveSuccesses" = ${t.consecutiveSuccesses},
        "lastCheckedAt" = ${checkedAt},
        "lastStatusChangeAt" = CASE WHEN ${t.changed} THEN ${checkedAt} ELSE "lastStatusChangeAt" END
      WHERE id = ${monitor.id}::uuid`;

    const resultEvent: CheckResultEvent = {
      type: 'check.result',
      monitorId: monitor.id,
      ok: outcome.ok,
      latencyMs: outcome.latencyMs,
      checkedAt: checkedAt.toISOString(),
    };
    await notify(tx, resultEvent);

    if (t.changed) {
      await tx.statusEvent.create({
        data: {
          monitorId: monitor.id,
          fromStatus: row.status,
          toStatus: t.nextStatus,
          at: checkedAt,
        },
      });
      const statusEvent: MonitorStatusEvent = {
        type: 'monitor.status',
        monitorId: monitor.id,
        from: row.status,
        to: t.nextStatus,
        at: checkedAt.toISOString(),
      };
      await notify(tx, statusEvent);
    }

    return { recorded: true, outcome, from: row.status, to: t.nextStatus, changed: t.changed };
  });

  const logFields = {
    monitorId: monitor.id,
    monitor: monitor.name,
    ok: outcome.ok,
    latencyMs: outcome.latencyMs,
    message: outcome.message,
  };
  if (!result.recorded) {
    deps.log.debug({ ...logFields, reason: result.reason }, 'check result discarded');
  } else if (result.changed) {
    deps.log.warn({ ...logFields, from: result.from, to: result.to }, 'monitor status changed');
  } else {
    deps.log.info({ ...logFields, status: result.to }, 'check');
  }
  return result;
}

/**
 * Decrypts the monitor's secret (if any) and runs the check. Records nothing; used by
 * runCheck and by `npm run check:once`. A secret that can't be decrypted becomes a failed
 * result without running the check, and the message never includes the secret.
 */
export async function performCheck(
  monitor: MonitorToCheck,
  encryptionKey: Buffer,
  check: (input: MonitorCheckInput) => Promise<CheckOutcome> = runMonitorCheck,
): Promise<CheckOutcome> {
  let secret: string | null = null;
  if (monitor.secretEnc) {
    try {
      secret = decryptSecret(monitor.secretEnc, encryptionKey);
    } catch {
      return {
        ok: false,
        latencyMs: 0,
        message: 'Could not decrypt the saved secret (was APP_ENCRYPTION_KEY changed?)',
        details: {},
      };
    }
  }
  return check({
    type: monitor.type,
    config: monitor.config,
    secret,
    timeoutMs: monitor.timeoutMs,
  });
}

async function notify(tx: Prisma.TransactionClient, event: CheckResultEvent | MonitorStatusEvent) {
  await tx.$executeRaw`SELECT pg_notify(${EVENTS_CHANNEL}, ${JSON.stringify(event)})`;
}

/** Drops undefined values so the details are plain JSON for the JSONB column. */
function toJson(details: CheckDetails): Prisma.InputJsonObject {
  return JSON.parse(JSON.stringify(details)) as Prisma.InputJsonObject;
}
