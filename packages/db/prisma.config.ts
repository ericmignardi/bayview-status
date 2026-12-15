import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'prisma/config';

// Prisma 7 no longer reads .env itself. Load the repo-root .env (if present) so
// `npm run db:migrate` works from PowerShell; real env vars (CI, Docker) still win.
const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const url = process.env.DATABASE_URL;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // `prisma generate` doesn't need a database, so the URL is optional here
  // (CI runs generate during `npm ci`, before DATABASE_URL is set).
  ...(url ? { datasource: { url } } : {}),
});
