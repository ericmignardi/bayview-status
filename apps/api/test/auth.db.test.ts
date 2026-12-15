import { SESSION_COOKIE_NAME, SESSION_IDLE_MS, hashSessionToken } from '@bayview/core';
import {
  INVALID_CREDENTIALS_MESSAGE,
  SIGN_IN_RATE_LIMIT_MESSAGE,
  apiErrorSchema,
  meResponseSchema,
} from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  TEST_PASSWORD,
  buildTestApp,
  createTestPrisma,
  createUser,
  csrf,
  resetDatabase,
  signIn,
  signInCookie,
} from './helpers.js';

const prisma = createTestPrisma();
let app: FastifyInstance;

beforeAll(async () => {
  app = await buildTestApp(prisma);
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDatabase(prisma);
});

const me = (cookie?: string) =>
  app.inject({ method: 'GET', url: '/api/auth/me', headers: cookie ? { cookie } : {} });

describe('POST /api/auth/sign-in', () => {
  it('signs in with the right password and sets a safe session cookie', async () => {
    const user = await createUser(prisma, { email: 'tech@bayview.local' });
    const res = await signIn(app, 'tech@bayview.local');

    expect(res.statusCode).toBe(200);
    expect(meResponseSchema.parse(res.json()).user).toMatchObject({
      id: user.id,
      email: 'tech@bayview.local',
      role: 'TECHNICIAN',
    });
    const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE_NAME);
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(cookie?.maxAge).toBeUndefined();
    expect(res.body).not.toContain('passwordHash');
  });

  it('stores only the hash of the session token', async () => {
    await createUser(prisma, { email: 'tech@bayview.local' });
    const res = await signIn(app, 'tech@bayview.local');
    const signed = res.cookies.find((c) => c.name === SESSION_COOKIE_NAME)?.value ?? '';
    const token = app.unsignCookie(decodeURIComponent(signed)).value ?? '';

    const sessions = await prisma.session.findMany();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.id).toBe(hashSessionToken(token));
    expect(sessions[0]?.id).not.toBe(token);
    expect(sessions[0]!.expiresAt.getTime() - sessions[0]!.lastSeenAt.getTime()).toBe(
      SESSION_IDLE_MS,
    );
  });

  it('accepts the email in any case', async () => {
    await createUser(prisma, { email: 'tech@bayview.local' });
    const res = await signIn(app, '  Tech@Bayview.LOCAL ');
    expect(res.statusCode).toBe(200);
  });

  it('records lastLoginAt and an auth.sign_in audit row', async () => {
    const user = await createUser(prisma, { email: 'tech@bayview.local' });
    await signIn(app, 'tech@bayview.local');

    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.lastLoginAt).toBeInstanceOf(Date);
    const audit = await prisma.auditLog.findMany();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: 'auth.sign_in',
      userId: user.id,
      entityId: user.id,
      ip: '127.0.0.1',
    });
  });

  it.each([
    ['wrong password', 'tech@bayview.local', 'wrong-password-123', 'wrong_password'],
    ['unknown email', 'nobody@bayview.local', TEST_PASSWORD, 'unknown_email'],
    ['disabled user', 'off@bayview.local', TEST_PASSWORD, 'disabled'],
  ])('%s → 401 with the same generic message, no cookie', async (_c, email, password, reason) => {
    await createUser(prisma, { email: 'tech@bayview.local' });
    await createUser(prisma, { email: 'off@bayview.local', isActive: false });

    const res = await signIn(app, email, password);
    expect(res.statusCode).toBe(401);
    expect(apiErrorSchema.parse(res.json()).error).toEqual({
      code: 'INVALID_CREDENTIALS',
      message: INVALID_CREDENTIALS_MESSAGE,
    });
    expect(res.cookies.find((c) => c.name === SESSION_COOKIE_NAME)).toBeUndefined();
    expect(await prisma.session.count()).toBe(0);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'auth.sign_in_failed' },
    });
    expect(audit.userId).toBeNull();
    expect(audit.details).toEqual({ email, reason });
    expect(JSON.stringify(audit.details)).not.toContain(password);
  });
});

describe('session cookie', () => {
  it('GET /api/auth/me returns the user when signed in, 401 otherwise', async () => {
    await createUser(prisma, { email: 'tech@bayview.local', name: 'Tess Tech' });
    const cookie = await signInCookie(app, 'tech@bayview.local');

    const ok = await me(cookie);
    expect(ok.statusCode).toBe(200);
    expect(meResponseSchema.parse(ok.json()).user.name).toBe('Tess Tech');

    const anon = await me();
    expect(anon.statusCode).toBe(401);
    expect(apiErrorSchema.parse(anon.json()).error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects a tampered cookie', async () => {
    await createUser(prisma, { email: 'tech@bayview.local' });
    const cookie = await signInCookie(app, 'tech@bayview.local');
    const tampered = cookie.replace(/.$/, (ch) => (ch === 'A' ? 'B' : 'A'));
    expect((await me(tampered)).statusCode).toBe(401);
  });

  it('expires after 8 hours of inactivity and deletes the session', async () => {
    await createUser(prisma, { email: 'tech@bayview.local' });
    const cookie = await signInCookie(app, 'tech@bayview.local');
    await prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });

    expect((await me(cookie)).statusCode).toBe(401);
    expect(await prisma.session.count()).toBe(0);
  });

  it('slides the expiry forward on activity', async () => {
    await createUser(prisma, { email: 'tech@bayview.local' });
    const cookie = await signInCookie(app, 'tech@bayview.local');
    const tenMinutesAgo = new Date(Date.now() - 10 * 60_000);
    await prisma.session.updateMany({
      data: {
        lastSeenAt: tenMinutesAgo,
        expiresAt: new Date(tenMinutesAgo.getTime() + SESSION_IDLE_MS),
      },
    });

    expect((await me(cookie)).statusCode).toBe(200);
    const session = await prisma.session.findFirstOrThrow();
    expect(session.lastSeenAt.getTime()).toBeGreaterThan(tenMinutesAgo.getTime());
    expect(session.expiresAt.getTime()).toBeGreaterThan(Date.now() + SESSION_IDLE_MS - 60_000);
  });

  it('stops working as soon as the user is disabled', async () => {
    const user = await createUser(prisma, { email: 'tech@bayview.local' });
    const cookie = await signInCookie(app, 'tech@bayview.local');
    await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });
    expect((await me(cookie)).statusCode).toBe(401);
  });
});

describe('POST /api/auth/sign-out', () => {
  it('ends the session on the server, clears the cookie and audits it', async () => {
    const user = await createUser(prisma, { email: 'tech@bayview.local' });
    const cookie = await signInCookie(app, 'tech@bayview.local');

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-out',
      headers: { ...csrf, cookie },
    });
    expect(res.statusCode).toBe(204);
    const cleared = res.cookies.find((c) => c.name === SESSION_COOKIE_NAME);
    expect(cleared?.value).toBe('');
    expect(await prisma.session.count()).toBe(0);
    // The old cookie is useless now, even if someone kept a copy.
    expect((await me(cookie)).statusCode).toBe(401);
    expect(
      await prisma.auditLog.count({ where: { action: 'auth.sign_out', userId: user.id } }),
    ).toBe(1);
  });

  it('is harmless when not signed in', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/sign-out', headers: csrf });
    expect(res.statusCode).toBe(204);
  });
});

describe('sign-in rate limit', () => {
  it('allows 5 attempts per minute per IP, then returns 429 with a friendly message', async () => {
    const limited = await buildTestApp(prisma, { signInMaxPerMinute: 5 });
    try {
      await createUser(prisma, { email: 'tech@bayview.local' });
      for (let i = 0; i < 5; i++) {
        const res = await signIn(limited, 'tech@bayview.local', 'wrong-password-123', '10.0.0.1');
        expect(res.statusCode).toBe(401);
      }
      const blocked = await signIn(limited, 'tech@bayview.local', TEST_PASSWORD, '10.0.0.1');
      expect(blocked.statusCode).toBe(429);
      expect(blocked.headers['retry-after']).toBeDefined();
      expect(apiErrorSchema.parse(blocked.json()).error).toEqual({
        code: 'RATE_LIMITED',
        message: SIGN_IN_RATE_LIMIT_MESSAGE,
      });

      // A different IP is unaffected.
      const other = await signIn(limited, 'tech@bayview.local', TEST_PASSWORD, '10.0.0.2');
      expect(other.statusCode).toBe(200);
    } finally {
      await limited.close();
    }
  });
});
