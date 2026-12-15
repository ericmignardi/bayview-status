import {
  LOG_REDACT_CENSOR,
  LOG_REDACT_PATHS,
  parseEncryptionKey,
  type CheckOutcome,
  type MonitorCheckInput,
} from '@bayview/core';
import { createDispatcher, type NotificationDispatcher, type PrismaClient } from '@bayview/db';
import type { HealthResponse, ServerEnv } from '@bayview/shared';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import { authPlugin } from './plugins/auth.js';
import { csrfPlugin } from './plugins/csrf.js';
import { errorsPlugin } from './plugins/errors.js';
import { webPlugin } from './plugins/web.js';
import { publicConfigRoutes } from './routes/public/config.js';
import { publicIncidentRoutes } from './routes/public/incidents.js';
import { publicStatusRoutes } from './routes/public/status.js';
import { auditRoutes } from './routes/staff/audit.js';
import { EventHub } from './lib/events.js';
import { authRoutes } from './routes/staff/auth.js';
import { dashboardRoutes } from './routes/staff/dashboard.js';
import { demoRoutes } from './routes/staff/demo.js';
import { eventRoutes } from './routes/staff/events.js';
import { incidentRoutes } from './routes/staff/incidents.js';
import { monitorRoutes } from './routes/staff/monitors.js';
import { notificationRoutes } from './routes/staff/notifications.js';
import { serviceRoutes } from './routes/staff/services.js';
import { userRoutes } from './routes/staff/users.js';

export interface AppOptions {
  env: Pick<
    ServerEnv,
    'LOG_LEVEL' | 'SESSION_SECRET' | 'APP_ENCRYPTION_KEY' | 'DEMO_MODE' | 'PUBLIC_BASE_URL' | 'TZ'
  >;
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
  /** Override for tests only: a dispatcher with a fake fetch. */
  dispatcher?: NotificationDispatcher;
  /**
   * The built web app (apps/web/dist) to serve at / and /admin. Left out in development,
   * where Vite serves the web app, and in most tests.
   */
  webDistDir?: string;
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
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        // The app is served over plain HTTP (localhost in demo mode, the LAN in lab mode).
        // Upgrading requests to HTTPS would break every asset, so this default is off.
        upgradeInsecureRequests: null,
      },
    },
  });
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
  const encryptionKey = parseEncryptionKey(env.APP_ENCRYPTION_KEY);
  // Alerts for people's actions (manual incidents, public updates, resolve) are sent from
  // the API; the worker sends the automatic ones (PLAN §1 diagram).
  const dispatcher =
    options.dispatcher ??
    createDispatcher({ prisma, encryptionKey, publicBaseUrl: env.PUBLIC_BASE_URL, log: app.log });

  serviceRoutes(app, { prisma });
  notificationRoutes(app, { prisma, encryptionKey, dispatcher });
  monitorRoutes(app, {
    prisma,
    encryptionKey,
    demoMode: env.DEMO_MODE,
    ...(options.check ? { check: options.check } : {}),
  });

  const now = options.now ? { now: options.now } : {};
  dashboardRoutes(app, { prisma, timeZone: env.TZ, ...now });
  incidentRoutes(app, { prisma, dispatcher, ...now });

  // Public status page (US-16, US-17): no sign-in, filtered shapes only.
  publicStatusRoutes(app, { prisma, timeZone: env.TZ, ...now });
  publicIncidentRoutes(app, { prisma, ...now });
  publicConfigRoutes(app, { demoMode: env.DEMO_MODE });
  // Demo controls only exist in demo mode; otherwise their paths answer 404.
  if (env.DEMO_MODE) demoRoutes(app, { prisma, ...now });

  if (options.eventsDatabaseUrl) {
    const hub = new EventHub({ connectionString: options.eventsDatabaseUrl, log: app.log });
    app.addHook('onReady', () => hub.start());
    app.addHook('onClose', () => hub.stop());
    eventRoutes(app, { hub });
  }

  // Last, so its catch-all never shadows an API route.
  if (options.webDistDir) await app.register(webPlugin, { root: options.webDistDir });

  return app;
}
