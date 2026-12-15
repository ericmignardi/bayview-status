import type { PrismaClient } from '@bayview/db';
import { EVENTS_CHANNEL, workerEventSchema, type WorkerEvent } from '@bayview/shared';

type NotifyClient = Pick<PrismaClient, '$executeRaw'>;

/**
 * Sends one event on the shared channel (the same one the worker uses), so every API
 * instance's listener forwards it to connected staff browsers. Inside a transaction, pass
 * the transaction client: Postgres then delivers the event only if the transaction commits.
 */
export async function publishEvent(db: NotifyClient, event: WorkerEvent): Promise<void> {
  const payload = JSON.stringify(workerEventSchema.parse(event));
  await db.$executeRaw`SELECT pg_notify(${EVENTS_CHANNEL}, ${payload})`;
}
