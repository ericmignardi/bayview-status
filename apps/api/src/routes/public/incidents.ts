import type { PrismaClient } from '@bayview/db';
import {
  idParamsSchema,
  publicIncidentResponseSchema,
  type PublicIncidentResponse,
} from '@bayview/shared';
import type { FastifyInstance } from 'fastify';
import {
  publicIncidentDetailSelect,
  publicIncidentWhere,
  toPublicIncidentDetail,
} from '../../lib/publicDto.js';
import { notFound } from '../../plugins/errors.js';

export interface PublicIncidentRouteOptions {
  prisma: PrismaClient;
  /** Swappable for tests. */
  now?: () => Date;
}

/**
 * GET /api/public/incidents/:id (US-17). No sign-in. Public updates only, newest first.
 * An incident that affects no public service answers 404, exactly like one that doesn't
 * exist, so the page doesn't even reveal that it happened.
 */
export function publicIncidentRoutes(app: FastifyInstance, opts: PublicIncidentRouteOptions): void {
  const { prisma } = opts;
  const clock = opts.now ?? (() => new Date());

  app.get('/api/public/incidents/:id', async (request): Promise<PublicIncidentResponse> => {
    // A malformed id is just another incident that doesn't exist.
    const params = idParamsSchema.safeParse(request.params);
    if (!params.success) throw notFound('Incident not found');

    const row = await prisma.incident.findFirst({
      where: { ...publicIncidentWhere, id: params.data.id },
      select: publicIncidentDetailSelect,
    });
    if (!row) throw notFound('Incident not found');

    // Strict parse: a field that isn't on the public allowlist fails here instead of leaking.
    return publicIncidentResponseSchema.parse({
      generatedAt: clock().toISOString(),
      incident: toPublicIncidentDetail(row),
    });
  });
}
