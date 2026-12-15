// `npm run db:seed:checks`: adds the self-check monitors used to try the check engine
// locally (see packages/db/src/seed/checks.ts). Safe to run more than once.
import { serverEnvSchema } from '@bayview/shared';
import { createPrismaClient } from './client.js';
import { TEST_TARGET_PORT, seedChecks } from './seed/checks.js';

const parsed = serverEnvSchema.pick({ DATABASE_URL: true }).safeParse(process.env);
if (!parsed.success) {
  console.error('DATABASE_URL is missing or invalid. Run `npm run setup:env` first.');
  process.exit(1);
}

const prisma = createPrismaClient(parsed.data.DATABASE_URL);
try {
  const result = await seedChecks(prisma, { databaseUrl: parsed.data.DATABASE_URL });
  console.log(`Self-check monitors created: ${result.created}.`);
  for (const m of result.monitors) console.log(`  ${m.id}  ${m.type.padEnd(4)}  ${m.name}`);
  console.log(
    `\n"Test target" is DOWN until you run \`npm run target\` (port ${TEST_TARGET_PORT}).` +
      '\nDebug one monitor with `npm run check:once -- --monitor <id>`.',
  );
} finally {
  await prisma.$disconnect();
}
