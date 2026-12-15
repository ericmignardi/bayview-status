import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

/**
 * Creates a Prisma client that talks to Postgres through the `pg` driver
 * (Prisma 7's driver-adapter model). Callers own the client and must
 * `await prisma.$disconnect()` on shutdown.
 */
export function createPrismaClient(databaseUrl: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
}
