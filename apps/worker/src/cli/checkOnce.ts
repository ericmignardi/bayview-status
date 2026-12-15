// `npm run check:once -- --monitor <id>`: runs one monitor's check right now and prints the
// result. For debugging only: like "Test now", it stores nothing and changes no status.
// Exit code: 0 = check passed, 2 = check failed, 1 = usage or setup error.
import { parseArgs } from 'node:util';
import { parseEncryptionKey } from '@bayview/core';
import { createPrismaClient } from '@bayview/db';
import { parseServerEnv } from '@bayview/shared';
import { z } from 'zod';
import { performCheck } from '../runCheck.js';

const USAGE = 'Usage: npm run check:once -- --monitor <monitor id>';

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

let monitorId: string;
try {
  const { values } = parseArgs({ options: { monitor: { type: 'string', short: 'm' } } });
  const parsed = z.uuid().safeParse(values.monitor);
  if (!parsed.success) fail(`${USAGE}\nThe monitor id must be a UUID.`);
  monitorId = parsed.data;
} catch (err) {
  fail(`${(err as Error).message}\n${USAGE}`);
}

let env;
try {
  env = parseServerEnv(process.env);
} catch (err) {
  // Names the invalid variables only, never their values.
  fail(`${(err as Error).message}\nRun \`npm run setup:env\` to create .env.`);
}

const prisma = createPrismaClient(env.DATABASE_URL);
try {
  const monitor = await prisma.monitor.findUnique({
    where: { id: monitorId },
    select: { id: true, name: true, type: true, config: true, secretEnc: true, timeoutMs: true },
  });
  if (!monitor) fail(`No monitor with id ${monitorId}.`);

  const outcome = await performCheck(monitor, parseEncryptionKey(env.APP_ENCRYPTION_KEY));
  // Config and details never hold secrets (the bind password lives only in secretEnc).
  console.log(
    JSON.stringify(
      {
        monitor: monitor.name,
        type: monitor.type,
        config: monitor.config,
        ok: outcome.ok,
        latencyMs: outcome.latencyMs,
        message: outcome.message,
        details: outcome.details,
      },
      null,
      2,
    ),
  );
  process.exitCode = outcome.ok ? 0 : 2;
} finally {
  await prisma.$disconnect();
}
