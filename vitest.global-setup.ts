// Runs once before the `db` test project: creates the test database if it's missing
// and applies all Prisma migrations to it.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const PRISMA_CLI = fileURLToPath(new URL('./node_modules/prisma/build/index.js', import.meta.url));
const DB_PACKAGE = fileURLToPath(new URL('./packages/db/', import.meta.url));

export default async function setup(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is not set (see vitest.config.ts).');

  const target = new URL(url);
  const dbName = decodeURIComponent(target.pathname.slice(1));
  if (!/^[a-z0-9_]+$/.test(dbName)) throw new Error(`Unexpected test database name: ${dbName}`);

  // Connect to the built-in `postgres` database to create the test one.
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const client = new pg.Client({ connectionString: admin.toString() });
  try {
    await client.connect();
  } catch (err) {
    throw new Error(
      `Can't reach Postgres for the db tests (${target.host}). Run \`npm run db:up\` first.`,
      { cause: err },
    );
  }
  try {
    const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    // Identifiers can't be query parameters; the name was checked against a safe pattern above.
    if (exists.rowCount === 0) await client.query(`CREATE DATABASE "${dbName}"`);
  } finally {
    await client.end();
  }

  // process.execPath + the CLI's JS file avoids `npx`/.cmd differences between Windows and Linux.
  execFileSync(process.execPath, [PRISMA_CLI, 'migrate', 'deploy'], {
    cwd: DB_PACKAGE,
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
}
