import { LOG_REDACT_CENSOR, LOG_REDACT_PATHS } from '@bayview/core';
import type { HealthResponse, ServerEnv } from '@bayview/shared';
import Fastify, { type FastifyInstance } from 'fastify';

export interface AppOptions {
  logLevel: ServerEnv['LOG_LEVEL'];
}

/** Builds the Fastify app without starting it, so tests can use `app.inject()`. */
export function buildApp(options: AppOptions): FastifyInstance {
  const app = Fastify({
    logger: {
      level: options.logLevel,
      redact: { paths: [...LOG_REDACT_PATHS], censor: LOG_REDACT_CENSOR },
    },
  });

  app.get('/api/health', (): HealthResponse => ({
    status: 'ok',
    service: 'api',
    uptimeSec: Math.floor(process.uptime()),
    time: new Date().toISOString(),
  }));

  return app;
}
