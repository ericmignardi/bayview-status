import type { PrismaClient } from '@bayview/db';
import { WORKER_HEARTBEAT_KEY, type HeartbeatValue } from '@bayview/shared';
import type { Logger } from 'pino';

export const HEARTBEAT_INTERVAL_MS = 30_000;

/** Records "the worker is alive" in AppSetting; the UI warns when it's over 2 minutes old. */
export async function writeHeartbeat(prisma: PrismaClient, at: Date = new Date()): Promise<void> {
  const value: HeartbeatValue = { at: at.toISOString() };
  await prisma.appSetting.upsert({
    where: { key: WORKER_HEARTBEAT_KEY },
    create: { key: WORKER_HEARTBEAT_KEY, value },
    update: { value },
  });
}

/**
 * Writes a heartbeat now and then every `intervalMs`. A failed write (e.g. the database is
 * briefly down) is logged and retried next time; it never stops the worker.
 * Returns a function that stops the timer.
 */
export function startHeartbeat(
  prisma: PrismaClient,
  log: Logger,
  intervalMs = HEARTBEAT_INTERVAL_MS,
): () => void {
  const beat = () =>
    writeHeartbeat(prisma).then(
      () => log.debug('heartbeat'),
      (err: unknown) => log.error({ err }, 'heartbeat write failed'),
    );
  void beat();
  const timer = setInterval(() => void beat(), intervalMs);
  return () => clearInterval(timer);
}
