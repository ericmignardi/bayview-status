import { parseServerEnv } from '@bayview/shared';
import { createLogger } from './logger.js';

let env;
try {
  env = parseServerEnv(process.env);
} catch (err) {
  // The message lists variable names only, never their values.
  console.error((err as Error).message);
  console.error('Run `npm run setup:env` to create .env.');
  process.exit(1);
}

const log = createLogger(env.LOG_LEVEL);
log.info({ concurrency: env.WORKER_CONCURRENCY, demoMode: env.DEMO_MODE }, 'worker started');

// Placeholder tick at the planned heartbeat cadence. Phase 2 replaces this with the
// scheduler and writes the heartbeat to AppSetting; for now it keeps the process alive.
const HEARTBEAT_MS = 30_000;
const heartbeat = setInterval(() => log.debug('heartbeat'), HEARTBEAT_MS);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    clearInterval(heartbeat);
    log.info({ signal }, 'worker stopped');
    process.exit(0);
  });
}
