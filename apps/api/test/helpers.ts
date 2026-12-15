import { SESSION_COOKIE_NAME, hashPassword } from '@bayview/core';
import { createPrismaClient, type PrismaClient } from '@bayview/db';
import { CSRF_HEADER, CSRF_HEADER_VALUE, parseServerEnv, type Role } from '@bayview/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp, type AppOptions } from '../src/app.js';

/** A valid env for tests: fixed fake secrets, the test database, silent logs. */
export const testEnv = parseServerEnv({
  NODE_ENV: 'test',
  DATABASE_URL: process.env.TEST_DATABASE_URL,
  SESSION_SECRET: 'test-session-secret-that-is-at-least-32-chars',
  APP_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
  LOG_LEVEL: 'silent',
});

export const csrf = { [CSRF_HEADER]: CSRF_HEADER_VALUE };

export function createTestPrisma(): PrismaClient {
  return createPrismaClient(testEnv.DATABASE_URL);
}

export function buildTestApp(
  prisma: PrismaClient,
  opts: Pick<AppOptions, 'signInMaxPerMinute' | 'check' | 'now' | 'eventsDatabaseUrl'> & {
    demoMode?: boolean;
  } = {},
): Promise<FastifyInstance> {
  return buildApp({
    env: { ...testEnv, DEMO_MODE: opts.demoMode ?? false },
    prisma,
    // Most tests sign in many times; only the rate-limit test uses the real limit.
    signInMaxPerMinute: opts.signInMaxPerMinute ?? 1000,
    ...(opts.check ? { check: opts.check } : {}),
    ...(opts.now ? { now: opts.now } : {}),
    ...(opts.eventsDatabaseUrl ? { eventsDatabaseUrl: opts.eventsDatabaseUrl } : {}),
  });
}

/** Empties every table (keeps the migrations table). */
export async function resetDatabase(prisma: PrismaClient): Promise<void> {
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (rows.length === 0) return;
  const tables = rows.map((r) => `"public"."${r.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
}

export const TEST_PASSWORD = 'correct-horse-battery';

export async function createUser(
  prisma: PrismaClient,
  data: { email: string; role?: Role; isActive?: boolean; name?: string },
) {
  return prisma.user.create({
    data: {
      email: data.email,
      name: data.name ?? data.email.split('@')[0] ?? 'Test user',
      role: data.role ?? 'TECHNICIAN',
      isActive: data.isActive ?? true,
      passwordHash: await hashPassword(TEST_PASSWORD),
    },
  });
}

export function signIn(
  app: FastifyInstance,
  email: string,
  password = TEST_PASSWORD,
  remoteAddress = '127.0.0.1',
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: 'POST',
    url: '/api/auth/sign-in',
    headers: csrf,
    payload: { email, password },
    remoteAddress,
  });
}

/** Signs in and returns a Cookie header value for later requests. */
export async function signInCookie(app: FastifyInstance, email: string): Promise<string> {
  const res = await signIn(app, email);
  if (res.statusCode !== 200) throw new Error(`sign-in failed: ${res.statusCode} ${res.body}`);
  const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE_NAME);
  if (!cookie) throw new Error('no session cookie set');
  return `${cookie.name}=${cookie.value}`;
}
