import { DEMO_ACCOUNTS, appConfigResponseSchema, type AppConfigResponse } from '@bayview/shared';
import type { FastifyInstance } from 'fastify';

/**
 * GET /api/public/config: what the web app needs before anyone signs in (no auth).
 * In demo mode it includes the demo accounts for the sign-in page (US-01, US-21); those
 * are public by design. Outside demo mode it says only `{ demoMode: false }`.
 */
export function publicConfigRoutes(app: FastifyInstance, opts: { demoMode: boolean }): void {
  const body: AppConfigResponse = appConfigResponseSchema.parse(
    opts.demoMode
      ? {
          demoMode: true,
          demoAccounts: DEMO_ACCOUNTS.map(({ role, email, password }) => ({
            role,
            email,
            password,
          })),
        }
      : { demoMode: false },
  );
  app.get('/api/public/config', (): AppConfigResponse => body);
}
