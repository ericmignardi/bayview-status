import { parseEncryptionKey } from '@bayview/core';
import { createDispatcher, createPrismaClient } from '@bayview/db';
import { parseServerEnv, type ServerEnv } from '@bayview/shared';
import { startHeartbeat } from './heartbeat.js';
import { startRetentionJob } from './jobs/retention.js';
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

const dispatcher = createDispatcher({
  prisma,
  encryptionKey,
  publicBaseUrl: env.PUBLIC_BASE_URL,
  log,
});

const scheduler = new Scheduler({
  load: () => loadActiveMonitors(prisma),
  run: (monitor) => runCheck(monitor, { prisma, encryptionKey, log, dispatcher }),
  concurrency: env.WORKER_CONCURRENCY,
  log,
});

const stopHeartbeat = startHeartbeat(prisma, log);
// Rolls up and purges old results at 02:00 local, and on startup if last night's run was missed.
const stopRetention = startRetentionJob({
  prisma,
  log,
  retentionDays: env.RETENTION_DAYS,
  timeZone: env.TZ,
});
await scheduler.start();
log.info(
  {
    concurrency: env.WORKER_CONCURRENCY,
    demoMode: env.DEMO_MODE,
    retentionDays: env.RETENTION_DAYS,
    timeZone: env.TZ,
    monitors: scheduler.scheduledIds.length,
  },
  'worker started',
);

const SHUTDOWN_GRACE_MS = 5_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms).unref());

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    if (stopping) return;
    stopping = true;
    log.info({ signal }, 'worker stopping');
    stopHeartbeat();
    void Promise.all([scheduler.stop(), stopRetention()])
      // Give alerts already being sent a moment to finish (a pending 30 s retry is dropped).
      .then(() => Promise.race([dispatcher.idle(), sleep(SHUTDOWN_GRACE_MS)]))
      .then(() => prisma.$disconnect())
      .finally(() => {
        log.info('worker stopped');
        process.exit(0);
      });
  });
}
