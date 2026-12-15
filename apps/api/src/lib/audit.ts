import type { Prisma, PrismaClient } from '@bayview/db';
import type { AuditAction, AuditEntityType } from '@bayview/shared';
import type { FastifyRequest } from 'fastify';

export interface AuditEntry {
  action: AuditAction;
  entityType: AuditEntityType;
  entityId?: string | null;
  /** Never put secrets (passwords, hashes, tokens) in here: admins can read it. */
  details?: Prisma.InputJsonObject;
  /** Defaults to the signed-in user; pass explicitly for sign-in, where there's none yet. */
  userId?: string | null;
}

/** Client used for the write: the app's client, or a transaction's. */
type AuditClient = Pick<PrismaClient, 'auditLog'>;

/** Writes one AuditLog row for a staff action (US-19). */
export async function writeAudit(
  db: AuditClient,
  request: FastifyRequest,
  entry: AuditEntry,
): Promise<void> {
  await db.auditLog.create({
    data: {
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      details: entry.details ?? {},
      userId: entry.userId === undefined ? (request.user?.id ?? null) : entry.userId,
      ip: request.ip,
    },
  });
}
