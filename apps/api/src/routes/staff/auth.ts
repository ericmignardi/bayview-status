import {
  SESSION_COOKIE_NAME,
  generateSessionToken,
  hashSessionToken,
  sessionExpiresAt,
  verifyAgainstDummy,
  verifyPassword,
} from '@bayview/core';
import type { PrismaClient } from '@bayview/db';
import { INVALID_CREDENTIALS_MESSAGE, signInRequestSchema, type MeResponse } from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import { writeAudit } from '../../lib/audit.js';
import { SESSION_COOKIE_OPTIONS, clearSessionCookie, requireAuth } from '../../plugins/auth.js';
import { ApiError } from '../../plugins/errors.js';

export interface AuthRoutesOptions {
  prisma: PrismaClient;
  /** Sign-in attempts allowed per IP per minute (US-01: 5). */
  signInMaxPerMinute: number;
}

export function authRoutes(app: FastifyInstance, opts: AuthRoutesOptions): void {
  const { prisma } = opts;

  app.post(
    '/api/auth/sign-in',
    { config: { rateLimit: { max: opts.signInMaxPerMinute, timeWindow: '1 minute' } } },
    async (request, reply): Promise<MeResponse> => {
      const { email, password } = signInRequestSchema.parse(request.body);
      const user = await prisma.user.findUnique({ where: { email } });

      // Same message and roughly the same time for every failure, so the response
      // never reveals whether the email exists or the account is disabled.
      const passwordOk = user
        ? await verifyPassword(user.passwordHash, password)
        : await verifyAgainstDummy(password);
      if (!user || !passwordOk || !user.isActive) {
        const reason = !user ? 'unknown_email' : !passwordOk ? 'wrong_password' : 'disabled';
        await writeAudit(prisma, request, {
          action: 'auth.sign_in_failed',
          entityType: 'user',
          entityId: user?.id ?? null,
          userId: null,
          details: { email, reason },
        });
        throw new ApiError(401, 'INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE);
      }

      const now = new Date();
      const token = generateSessionToken();
      await prisma.$transaction([
        // Housekeeping: drop everyone's expired sessions while we're here.
        prisma.session.deleteMany({ where: { expiresAt: { lte: now } } }),
        prisma.session.create({
          data: {
            id: hashSessionToken(token),
            userId: user.id,
            createdAt: now,
            lastSeenAt: now,
            expiresAt: sessionExpiresAt(now),
          },
        }),
        prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: now } }),
      ]);
      await writeAudit(prisma, request, {
        action: 'auth.sign_in',
        entityType: 'user',
        entityId: user.id,
        userId: user.id,
      });

      void reply.setCookie(SESSION_COOKIE_NAME, token, SESSION_COOKIE_OPTIONS);
      return { user: { id: user.id, email: user.email, name: user.name, role: user.role } };
    },
  );

  app.post('/api/auth/sign-out', async (request, reply) => {
    if (request.sessionId && request.user) {
      await prisma.session.deleteMany({ where: { id: request.sessionId } });
      await writeAudit(prisma, request, {
        action: 'auth.sign_out',
        entityType: 'user',
        entityId: request.user.id,
      });
    }
    clearSessionCookie(reply);
    return reply.status(204).send();
  });

  app.get('/api/auth/me', { preHandler: requireAuth }, (request): MeResponse => {
    // requireAuth guarantees a user; the check keeps TypeScript happy without `!`.
    if (!request.user) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
    return { user: request.user };
  });
}
