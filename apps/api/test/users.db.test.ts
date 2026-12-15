import { verifyPassword } from '@bayview/core';
import { apiErrorSchema, userListResponseSchema, userResponseSchema } from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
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
let adminId: string;
let adminCookie: string;

beforeAll(async () => {
  app = await buildTestApp(prisma);
});
afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDatabase(prisma);
  adminId = (await createUser(prisma, { email: 'admin@bayview.local', role: 'ADMIN' })).id;
  adminCookie = await signInCookie(app, 'admin@bayview.local');
});

const post = (url: string, payload?: object, cookie = adminCookie) =>
  app.inject({ method: 'POST', url, headers: { ...csrf, cookie }, payload: payload ?? {} });

const newTech = {
  name: 'Tess Tech',
  email: 'Tess@Bayview.local',
  role: 'TECHNICIAN',
  password: 'temporary-pass-1',
};

describe('GET /api/users', () => {
  it('lists users without password hashes', async () => {
    await createUser(prisma, { email: 'tech@bayview.local' });
    const res = await app.inject({
      method: 'GET',
      url: '/api/users',
      headers: { cookie: adminCookie },
    });
    expect(res.statusCode).toBe(200);
    const { users } = userListResponseSchema.parse(res.json());
    expect(users.map((u) => u.email).sort()).toEqual(['admin@bayview.local', 'tech@bayview.local']);
    expect(res.body).not.toContain('passwordHash');
    expect(res.body).not.toContain('$argon2');
  });
});

describe('POST /api/users', () => {
  it('creates a user who can then sign in, and audits it without the password', async () => {
    const res = await post('/api/users', newTech);
    expect(res.statusCode).toBe(201);
    const { user } = userResponseSchema.parse(res.json());
    expect(user).toMatchObject({
      email: 'tess@bayview.local',
      role: 'TECHNICIAN',
      isActive: true,
      lastLoginAt: null,
    });

    expect((await signIn(app, 'tess@bayview.local', 'temporary-pass-1')).statusCode).toBe(200);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'user.created' } });
    expect(audit).toMatchObject({ userId: adminId, entityId: user.id });
    expect(audit.details).toEqual({
      email: 'tess@bayview.local',
      name: 'Tess Tech',
      role: 'TECHNICIAN',
    });
    expect(JSON.stringify(audit.details)).not.toContain('temporary-pass-1');
  });

  it('rejects a short temporary password, a bad email and an unknown role, per field', async () => {
    const res = await post('/api/users', {
      name: '',
      email: 'nope',
      role: 'OWNER',
      password: 'short',
    });
    expect(res.statusCode).toBe(400);
    const { error } = apiErrorSchema.parse(res.json());
    expect(error.code).toBe('VALIDATION');
    expect(Object.keys(error.fields ?? {}).sort()).toEqual(['email', 'name', 'password', 'role']);
    expect(error.fields?.password).toEqual(['Use at least 12 characters']);
  });

  it('returns 409 for an email that already exists (any case)', async () => {
    await post('/api/users', newTech);
    const res = await post('/api/users', { ...newTech, email: 'TESS@bayview.local' });
    expect(res.statusCode).toBe(409);
    expect(apiErrorSchema.parse(res.json()).error.fields?.email).toBeDefined();
  });
});

describe('disable / enable', () => {
  it('disabling signs the user out at once and blocks sign-in; enabling restores it', async () => {
    const tech = await createUser(prisma, { email: 'tech@bayview.local' });
    const techCookie = await signInCookie(app, 'tech@bayview.local');

    const disabled = await post(`/api/users/${tech.id}/disable`);
    expect(disabled.statusCode).toBe(200);
    expect(userResponseSchema.parse(disabled.json()).user.isActive).toBe(false);
    expect(await prisma.session.count({ where: { userId: tech.id } })).toBe(0);
    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: techCookie },
    });
    expect(me.statusCode).toBe(401);
    expect((await signIn(app, 'tech@bayview.local')).statusCode).toBe(401);

    const enabled = await post(`/api/users/${tech.id}/enable`);
    expect(userResponseSchema.parse(enabled.json()).user.isActive).toBe(true);
    expect((await signIn(app, 'tech@bayview.local')).statusCode).toBe(200);

    const actions = await prisma.auditLog.findMany({
      where: { entityId: tech.id, action: { startsWith: 'user.' } },
      orderBy: { createdAt: 'asc' },
    });
    expect(actions.map((a) => a.action)).toEqual(['user.disabled', 'user.enabled']);
  });

  it("won't let an admin disable themselves", async () => {
    const res = await post(`/api/users/${adminId}/disable`);
    expect(res.statusCode).toBe(409);
    expect(apiErrorSchema.parse(res.json()).error.message).toBe(
      "You can't disable your own account.",
    );
    const admin = await prisma.user.findUniqueOrThrow({ where: { id: adminId } });
    expect(admin.isActive).toBe(true);
  });

  it('does not write a second audit row when nothing changes', async () => {
    const tech = await createUser(prisma, { email: 'tech@bayview.local', isActive: false });
    expect((await post(`/api/users/${tech.id}/disable`)).statusCode).toBe(200);
    expect(await prisma.auditLog.count({ where: { action: 'user.disabled' } })).toBe(0);
  });

  it('returns 404 for an unknown id and 400 for a malformed one', async () => {
    expect((await post('/api/users/0190a5b0-0000-7000-8000-000000000000/enable')).statusCode).toBe(
      404,
    );
    expect((await post('/api/users/not-a-uuid/enable')).statusCode).toBe(400);
  });
});

describe('POST /api/users/:id/reset-password', () => {
  it('sets the new password, signs the user out everywhere and audits it', async () => {
    const tech = await createUser(prisma, { email: 'tech@bayview.local' });
    await signInCookie(app, 'tech@bayview.local');

    const res = await post(`/api/users/${tech.id}/reset-password`, {
      password: 'brand-new-password',
    });
    expect(res.statusCode).toBe(200);

    const after = await prisma.user.findUniqueOrThrow({ where: { id: tech.id } });
    await expect(verifyPassword(after.passwordHash, 'brand-new-password')).resolves.toBe(true);
    expect(await prisma.session.count({ where: { userId: tech.id } })).toBe(0);
    expect(
      await prisma.auditLog.count({ where: { action: 'user.password_reset', entityId: tech.id } }),
    ).toBe(1);
  });

  it("keeps the admin's own current session when they reset their own password", async () => {
    const res = await post(`/api/users/${adminId}/reset-password`, {
      password: 'admin-new-password',
    });
    expect(res.statusCode).toBe(200);
    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: adminCookie },
    });
    expect(me.statusCode).toBe(200);
  });

  it('requires at least 12 characters', async () => {
    const tech = await createUser(prisma, { email: 'tech@bayview.local' });
    const res = await post(`/api/users/${tech.id}/reset-password`, { password: 'short' });
    expect(res.statusCode).toBe(400);
  });
});
