// `npm run retention:once`: runs the retention job (US-20) right now, whatever the time,
// and prints what it did. For checking the job by hand; the worker runs it by itself at
// 02:00 local. Safe to run while the worker is running: a second run changes nothing.
import { createPrismaClient } from '@bayview/db';
import { parseServerEnv, type ServerEnv } from '@bayview/shared';
import { runRetention } from '../jobs/retention.js';

let env: ServerEnv;
try {
  env = parseServerEnv(process.env);
} catch (err) {
  // Names the invalid variables only, never their values.
  console.error(`${(err as Error).message}\nRun \`npm run setup:env\` to create .env.`);
  process.exit(1);
}

const prisma = createPrismaClient(env.DATABASE_URL);
try {
  const result = await runRetention(prisma, {
    retentionDays: env.RETENTION_DAYS,
    timeZone: env.TZ,
  });
  console.log(
    JSON.stringify({ ...result, retentionDays: env.RETENTION_DAYS, timeZone: env.TZ }, null, 2),
  );
} catch (err) {
  console.error('Retention job failed:', (err as Error).message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
