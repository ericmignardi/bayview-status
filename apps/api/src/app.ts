import {
  LOG_REDACT_CENSOR,
  LOG_REDACT_PATHS,
  parseEncryptionKey,
  type CheckOutcome,
  type MonitorCheckInput,
} from '@bayview/core';
import type { PrismaClient } from '@bayview/db';
import type { HealthResponse, ServerEnv } from '@bayview/shared';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import { authPlugin } from './plugins/auth.js';
import { csrfPlugin } from './plugins/csrf.js';
import { errorsPlugin } from './plugins/errors.js';
import { auditRoutes } from './routes/staff/audit.js';
import { EventHub } from './lib/events.js';
import { authRoutes } from './routes/staff/auth.js';
import { dashboardRoutes } from './routes/staff/dashboard.js';
import { eventRoutes } from './routes/staff/events.js';
import { monitorRoutes } from './routes/staff/monitors.js';
import { serviceRoutes } from './routes/staff/services.js';
import { userRoutes } from './routes/staff/users.js';

export interface AppOptions {
  env: Pick<ServerEnv, 'LOG_LEVEL' | 'SESSION_SECRET' | 'APP_ENCRYPTION_KEY' | 'DEMO_MODE'>;
  prisma: PrismaClient;
  /**
   * Database URL for the LISTEN connection behind GET /api/events. Without it the SSE route
   * isn't registered (most tests don't need it). The hub connects when the app is ready
   * and disconnects when it closes.
   */
  eventsDatabaseUrl?: string;
  /** Override for tests only; production uses the PRD's 5 per minute. */
  signInMaxPerMinute?: number;
  /** Override for tests only: pins the clock used by the dashboard and stats. */
  now?: () => Date;
  /** Override for tests only: replaces the real check drivers behind "Test now". */
  check?: (input: MonitorCheckInput) => Promise<CheckOutcome>;
}

/** Builds the Fastify app without starting it, so tests can use `app.inject()`. */
export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const { env, prisma } = options;
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      redact: { paths: [...LOG_REDACT_PATHS], censor: LOG_REDACT_CENSOR },
    },
  });

  await app.register(errorsPlugin);
  await app.register(helmet);
  await app.register(cookie, { secret: env.SESSION_SECRET });
  // global: false → only routes that opt in (sign-in) are limited.
  await app.register(rateLimit, { global: false });
  await app.register(csrfPlugin);
  await app.register(authPlugin, { prisma });

  app.get('/api/health', (): HealthResponse => ({
    status: 'ok',
    service: 'api',
    uptimeSec: Math.floor(process.uptime()),
    time: new Date().toISOString(),
  }));

  authRoutes(app, { prisma, signInMaxPerMinute: options.signInMaxPerMinute ?? 5 });
  userRoutes(app, { prisma });
  auditRoutes(app, { prisma });
  serviceRoutes(app, { prisma });
  monitorRoutes(app, {
    prisma,
    encryptionKey: parseEncryptionKey(env.APP_ENCRYPTION_KEY),
    demoMode: env.DEMO_MODE,
    ...(options.check ? { check: options.check } : {}),
  });

  dashboardRoutes(app, { prisma, ...(options.now ? { now: options.now } : {}) });
  if (options.eventsDatabaseUrl) {
    const hub = new EventHub({ connectionString: options.eventsDatabaseUrl, log: app.log });
    app.addHook('onReady', () => hub.start());
    app.addHook('onClose', () => hub.stop());
    eventRoutes(app, { hub });
  }

  return app;
}
