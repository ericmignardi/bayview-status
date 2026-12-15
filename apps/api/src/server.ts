import { createPrismaClient } from '@bayview/db';
import { parseServerEnv, type ServerEnv } from '@bayview/shared';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';

// apps/web/dist, seen from apps/api/src (tsx) or apps/api/dist (the bundle): both are
// two levels below apps/. Served only once `npm run build` has made it.
const webDistDir = fileURLToPath(new URL('../../web/dist/', import.meta.url));
const serveWeb = existsSync(`${webDistDir}index.html`);

let env: ServerEnv;
try {
  env = parseServerEnv(process.env);
} catch (err) {
  // The message lists variable names only, never their values.
  console.error((err as Error).message);
  console.error('Run `npm run setup:env` to create .env.');
  process.exit(1);
}

const prisma = createPrismaClient(env.DATABASE_URL);
const app = await buildApp({
  env,
  prisma,
  eventsDatabaseUrl: env.DATABASE_URL,
  ...(serveWeb ? { webDistDir } : {}),
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'shutting down');
    void app
      .close()
      .then(() => prisma.$disconnect())
      .then(() => process.exit(0));
  });
}

try {
  await app.listen({ host: env.API_HOST, port: env.API_PORT });
} catch (err) {
  app.log.error(err, 'failed to start');
  await prisma.$disconnect();
  process.exit(1);
}
