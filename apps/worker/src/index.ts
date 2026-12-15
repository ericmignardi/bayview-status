import { parseEncryptionKey } from '@bayview/core';
import { createPrismaClient } from '@bayview/db';
import { parseServerEnv, type ServerEnv } from '@bayview/shared';
import { startHeartbeat } from './heartbeat.js';
import { createLogger } from './logger.js';
import { runCheck } from './runCheck.js';
import { Scheduler, loadActiveMonitors } from './scheduler.js';

let env: ServerEnv;
try {
  env = parseServerEnv(process.env);
} catch (err) {
  // The message lists variable names only, never their values.
  console.error((err as Error).message);
  console.error('Run `npm run setup:env` to create .env.');
  process.exit(1);
}

const log = createLogger(env.LOG_LEVEL);
const prisma = createPrismaClient(env.DATABASE_URL);
const encryptionKey = parseEncryptionKey(env.APP_ENCRYPTION_KEY);

const scheduler = new Scheduler({
  load: () => loadActiveMonitors(prisma),
  run: (monitor) => runCheck(monitor, { prisma, encryptionKey, log }),
  concurrency: env.WORKER_CONCURRENCY,
  log,
});

const stopHeartbeat = startHeartbeat(prisma, log);
await scheduler.start();
log.info(
  {
    concurrency: env.WORKER_CONCURRENCY,
    demoMode: env.DEMO_MODE,
    monitors: scheduler.scheduledIds.length,
  },
  'worker started',
);

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    if (stopping) return;
    stopping = true;
    log.info({ signal }, 'worker stopping');
    stopHeartbeat();
    void scheduler
      .stop()
      .then(() => prisma.$disconnect())
      .finally(() => {
        log.info('worker stopped');
        process.exit(0);
      });
  });
}
