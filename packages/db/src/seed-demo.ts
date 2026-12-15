// `npm run db:seed:demo`: seeds demo mode's services, simulated monitors, 90 days of history,
// past incidents and demo accounts (US-21). Runs once; later runs print a note and stop.
// Refuses to run unless DEMO_MODE=true, so the demo accounts never reach a lab database.
import { serverEnvSchema } from '@bayview/shared';
import { z } from 'zod';
import { createPrismaClient } from './client.js';
import { DemoModeRequiredError, seedDemo } from './seed/demo.js';

const demoEnvSchema = serverEnvSchema
  .pick({ DATABASE_URL: true, DEMO_MODE: true, TZ: true })
  .extend({
    /** The app's web UI as the worker sees it; Docker sets http://app:3000/. */
    DEMO_SELF_URL: z.url().default('http://localhost:3000/'),
  });

const cleaned = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ''));
const parsed = demoEnvSchema.safeParse(cleaned);
if (!parsed.success) {
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  }
  process.exit(1);
}
const env = parsed.data;

const prisma = createPrismaClient(env.DATABASE_URL);
try {
  const result = await seedDemo(prisma, {
    demoMode: env.DEMO_MODE,
    databaseUrl: env.DATABASE_URL,
    selfUrl: env.DEMO_SELF_URL,
    timeZone: env.TZ,
  });
  if (!result.seeded) {
    console.log(`Demo data already seeded at ${result.seededAt}; nothing to do.`);
  } else {
    console.log(
      `Demo seeded: ${result.monitors} monitors, ${result.dailyUptimeRows} daily rollups, ` +
        `${result.checkResults} recent results, ${result.incidents} past incidents.`,
    );
  }
} catch (err) {
  if (err instanceof DemoModeRequiredError) {
    console.error(err.message);
    process.exitCode = 1;
  } else {
    throw err;
  }
} finally {
  await prisma.$disconnect();
}
