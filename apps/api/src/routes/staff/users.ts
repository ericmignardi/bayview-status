import { hashPassword } from '@bayview/core';
import { Prisma, type PrismaClient, type User } from '@bayview/db';
import {
  createUserRequestSchema,
  resetPasswordRequestSchema,
  userIdParamsSchema,
  type UserDto,
  type UserListResponse,
  type UserResponse,
} from '@bayview/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { writeAudit } from '../../lib/audit.js';
import { requireRole } from '../../plugins/auth.js';
import { ApiError, notFound } from '../../plugins/errors.js';

export function toUserDto(user: User): UserDto {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    isActive: user.isActive,
    createdAt: user.createdAt.toISOString(),
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
  };
}

function currentUserId(request: FastifyRequest): string {
  // Every route here runs after requireRole, so a user is always present.
  if (!request.user) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
  return request.user.id;
}

/** US-02: admins list, create, enable/disable users and reset passwords. */
export function userRoutes(app: FastifyInstance, opts: { prisma: PrismaClient }): void {
  const { prisma } = opts;
  const adminOnly = { preHandler: requireRole('ADMIN') };

  async function findUserOr404(id: string): Promise<User> {
    const user = await prisma.user.findUnique({ where: { id } });
    if (!user) throw notFound('User not found');
    return user;
  }

  app.get('/api/users', adminOnly, async (): Promise<UserListResponse> => {
    const users = await prisma.user.findMany({ orderBy: [{ isActive: 'desc' }, { name: 'asc' }] });
    return { users: users.map(toUserDto) };
  });

  app.post('/api/users', adminOnly, async (request, reply): Promise<UserResponse> => {
    const input = createUserRequestSchema.parse(request.body);
    let user: User;
    try {
      user = await prisma.user.create({
        data: {
          name: input.name,
          email: input.email,
          role: input.role,
          passwordHash: await hashPassword(input.password),
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ApiError(409, 'CONFLICT', 'A user with this email already exists.', {
          email: ['A user with this email already exists'],
        });
      }
      throw err;
    }
    await writeAudit(prisma, request, {
      action: 'user.created',
      entityType: 'user',
      entityId: user.id,
      details: { email: user.email, name: user.name, role: user.role },
    });
    void reply.status(201);
    return { user: toUserDto(user) };
  });

  app.post('/api/users/:id/disable', adminOnly, async (request): Promise<UserResponse> => {
    const { id } = userIdParamsSchema.parse(request.params);
    if (id === currentUserId(request)) {
      throw new ApiError(409, 'CONFLICT', "You can't disable your own account.");
    }
    const user = await findUserOr404(id);
    if (!user.isActive) return { user: toUserDto(user) };

    // Disabling also ends every session, so the user is signed out at once.
    const [updated] = await prisma.$transaction([
      prisma.user.update({ where: { id }, data: { isActive: false } }),
      prisma.session.deleteMany({ where: { userId: id } }),
    ]);
    await writeAudit(prisma, request, {
      action: 'user.disabled',
      entityType: 'user',
      entityId: id,
      details: { email: user.email },
    });
    return { user: toUserDto(updated) };
  });

  app.post('/api/users/:id/enable', adminOnly, async (request): Promise<UserResponse> => {
    const { id } = userIdParamsSchema.parse(request.params);
    const user = await findUserOr404(id);
    if (user.isActive) return { user: toUserDto(user) };

    const updated = await prisma.user.update({ where: { id }, data: { isActive: true } });
    await writeAudit(prisma, request, {
      action: 'user.enabled',
      entityType: 'user',
      entityId: id,
      details: { email: user.email },
    });
    return { user: toUserDto(updated) };
  });

  app.post('/api/users/:id/reset-password', adminOnly, async (request): Promise<UserResponse> => {
    const { id } = userIdParamsSchema.parse(request.params);
    const { password } = resetPasswordRequestSchema.parse(request.body);
    const user = await findUserOr404(id);

    // Signs the user out everywhere, except the admin's own current session.
    const [updated] = await prisma.$transaction([
      prisma.user.update({ where: { id }, data: { passwordHash: await hashPassword(password) } }),
      prisma.session.deleteMany({
        where: { userId: id, ...(request.sessionId ? { id: { not: request.sessionId } } : {}) },
      }),
    ]);
    await writeAudit(prisma, request, {
      action: 'user.password_reset',
      entityType: 'user',
      entityId: id,
      details: { email: user.email },
    });
    return { user: toUserDto(updated) };
  });
}
