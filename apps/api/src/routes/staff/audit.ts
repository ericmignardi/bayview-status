import type { Prisma, PrismaClient } from '@bayview/db';
import { auditQuerySchema, type AuditListResponse } from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import { requireRole } from '../../plugins/auth.js';

/** US-19: read-only, filterable, paginated audit log for admins. */
export function auditRoutes(app: FastifyInstance, opts: { prisma: PrismaClient }): void {
  const { prisma } = opts;

  app.get(
    '/api/audit',
    { preHandler: requireRole('ADMIN') },
    async (request): Promise<AuditListResponse> => {
      const { page, pageSize, userId, action } = auditQuerySchema.parse(request.query);
      const where: Prisma.AuditLogWhereInput = {
        ...(userId ? { userId } : {}),
        ...(action ? { action } : {}),
      };

      const [total, rows] = await prisma.$transaction([
        prisma.auditLog.count({ where }),
        prisma.auditLog.findMany({
          where,
          // id is a UUIDv7 (time-ordered), so it breaks ties within the same millisecond.
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: { user: { select: { id: true, name: true, email: true } } },
        }),
      ]);

      return {
        page,
        pageSize,
        total,
        entries: rows.map((row) => ({
          id: row.id,
          createdAt: row.createdAt.toISOString(),
          action: row.action,
          entityType: row.entityType,
          entityId: row.entityId,
          details:
            row.details && typeof row.details === 'object' && !Array.isArray(row.details)
              ? row.details
              : {},
          ip: row.ip,
          user: row.user,
        })),
      };
    },
  );
}
