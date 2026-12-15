// `npm run db:seed`: creates the first admin (ADMIN_EMAIL / ADMIN_PASSWORD) and the
// Bayview service groups and services. Safe to run more than once.
import { serverEnvSchema } from '@bayview/shared';
import { z } from 'zod';
import { createPrismaClient } from './client.js';
import { seedBase } from './seed/base.js';

const seedEnvSchema = serverEnvSchema.pick({ DATABASE_URL: true }).extend({
  ADMIN_EMAIL: z.email(),
  ADMIN_PASSWORD: z.string().min(12, { message: 'must be at least 12 characters' }),
});

const parsed = seedEnvSchema.safeParse(process.env);
if (!parsed.success) {
  // Names only: ADMIN_PASSWORD's value must never be printed.
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  }
  console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD in .env, then run `npm run db:seed` again.');
  process.exit(1);
}

const prisma = createPrismaClient(parsed.data.DATABASE_URL);
try {
  const result = await seedBase(prisma, {
    adminEmail: parsed.data.ADMIN_EMAIL,
    adminPassword: parsed.data.ADMIN_PASSWORD,
  });
  console.log(
    result.adminCreated
      ? `Created admin ${parsed.data.ADMIN_EMAIL.toLowerCase()}.`
      : `Admin ${parsed.data.ADMIN_EMAIL.toLowerCase()} already exists (password unchanged).`,
  );
  console.log(
    `Service groups created: ${result.groupsCreated}, services created: ${result.servicesCreated}.`,
  );
} finally {
  await prisma.$disconnect();
}
