import {
  SESSION_COOKIE_NAME,
  hashSessionToken,
  isSessionExpired,
  sessionExpiresAt,
  shouldTouchSession,
} from '@bayview/core';
import type { PrismaClient } from '@bayview/db';
import type { Role, SessionUser } from '@bayview/shared';
import type { CookieSerializeOptions } from '@fastify/cookie';
import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  HookHandlerDoneFunction,
} from 'fastify';
import fp from 'fastify-plugin';
import { forbidden, unauthenticated } from './errors.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in user, or null. Set by the auth plugin on every request. */
    user: SessionUser | null;
    /** The current session's database id (the token's hash), or null. */
    sessionId: string | null;
  }
}

/**
 * httpOnly: page scripts can't read it. SameSite=Lax: not sent on cross-site POSTs.
 * secure 'auto': marked Secure whenever the request came in over HTTPS.
 * No maxAge: the server-side 8 h idle expiry is what counts.
 */
export const SESSION_COOKIE_OPTIONS: CookieSerializeOptions = {
  path: '/',
  httpOnly: true,
  sameSite: 'lax',
  secure: 'auto',
  signed: true,
};

export function clearSessionCookie(reply: FastifyReply): void {
  void reply.clearCookie(SESSION_COOKIE_NAME, SESSION_COOKIE_OPTIONS);
}

/** preHandler: 401 unless signed in. */
export function requireAuth(
  request: FastifyRequest,
  _reply: FastifyReply,
  done: HookHandlerDoneFunction,
): void {
  done(request.user ? undefined : unauthenticated());
}

/** preHandler factory: 401 unless signed in, 403 unless the user has the role. */
export function requireRole(role: Role) {
  return (request: FastifyRequest, _reply: FastifyReply, done: HookHandlerDoneFunction): void => {
    if (!request.user) return done(unauthenticated());
    done(request.user.role === role ? undefined : forbidden());
  };
}

/**
 * Resolves the session cookie to a user on every API request:
 * check the signature → hash the token → look up the session → reject if expired
 * or the user is disabled → slide the expiry forward (at most once a minute).
 */
export const authPlugin = fp((app: FastifyInstance, opts: { prisma: PrismaClient }) => {
  const { prisma } = opts;
  app.decorateRequest('user', null);
  app.decorateRequest('sessionId', null);

  app.addHook('onRequest', async (request, reply) => {
    const raw = request.cookies[SESSION_COOKIE_NAME];
    if (!raw) return;

    const unsigned = request.unsignCookie(raw);
    if (!unsigned.valid || !unsigned.value) {
      clearSessionCookie(reply);
      return;
    }

    const id = hashSessionToken(unsigned.value);
    const session = await prisma.session.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, email: true, name: true, role: true, isActive: true } },
      },
    });
    const now = new Date();
    if (!session || isSessionExpired(session, now) || !session.user.isActive) {
      if (session) await prisma.session.delete({ where: { id } }).catch(() => undefined);
      clearSessionCookie(reply);
      return;
    }

    if (shouldTouchSession(session, now)) {
      await prisma.session.update({
        where: { id },
        data: { lastSeenAt: now, expiresAt: sessionExpiresAt(now) },
      });
    }

    const { isActive: _isActive, ...user } = session.user;
    request.user = user;
    request.sessionId = id;
  });
});
