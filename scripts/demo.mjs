// `npm run demo`: builds and starts demo mode in Docker (US-21), then prints where to go.
//   db + setup (migrations + demo seed, once) + app (http://localhost:3000) + worker
// It runs as its own compose project, `bayview-demo`, so it never touches the dev database.
// Stop it with `npm run demo:down` (add `-- -v` to also delete the demo database).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const envFile = fileURLToPath(new URL('../.env', import.meta.url));
const APP_URL = 'http://localhost:3000';
const started = Date.now();

function run(cmd, args, extraEnv = {}) {
  const result = spawnSync(cmd, args, {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
  });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function fail(message) {
  console.error(`\n${message}`);
  process.exit(1);
}

// 1. Docker must be running.
const docker = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], {
  encoding: 'utf8',
});
if (docker.error || docker.status !== 0) {
  fail(
    'Docker is not running. Start Docker Desktop, wait until it says "Engine running", then try again.',
  );
}

// 2. The containers need SESSION_SECRET and APP_ENCRYPTION_KEY from .env.
if (!existsSync(envFile)) {
  console.log('No .env yet: creating one with random secrets (npm run setup:env).');
  if (run(process.execPath, ['scripts/setup-env.mjs']) !== 0) fail('Creating .env failed.');
}
// Only checks that the two names have values; the values themselves are never printed.
const envText = readFileSync(envFile, 'utf8');
for (const name of ['SESSION_SECRET', 'APP_ENCRYPTION_KEY']) {
  if (!new RegExp(`^${name}=\\S+`, 'm').test(envText)) {
    fail(`${name} is empty in .env. Run \`npm run setup:env\`, then \`npm run demo\` again.`);
  }
}

// 3. Build, start, and wait until the app answers its health check.
console.log('Building and starting demo mode (the first build takes a few minutes)…\n');
const status = run(
  'docker',
  ['compose', '-p', 'bayview-demo', '--profile', 'app', 'up', '-d', '--build', '--wait'],
  { DB_PORT: '5434' },
);
if (status !== 0) {
  fail(
    'Demo mode did not start. See what happened with:\n' +
      '  docker compose -p bayview-demo --profile app logs setup app worker',
  );
}

// 4. Show the demo accounts the running app reports (one source of truth: the API).
let accounts = [];
try {
  const res = await fetch(`${APP_URL}/api/public/config`);
  accounts = (await res.json()).demoAccounts ?? [];
} catch {
  // The app was healthy a moment ago; the URLs below are still right.
}
const seconds = Math.round((Date.now() - started) / 1000);
console.log(`
Bayview Status demo is running (ready in ${seconds} s).

  Status page   ${APP_URL}
  Staff app     ${APP_URL}/admin
${accounts.map((a) => `  ${a.role === 'ADMIN' ? 'Admin     ' : 'Technician'}    ${a.email} / ${a.password}`).join('\n')}

Try it: sign in as the admin → Demo controls → "Simulate outage" on Help Desk.
Stop with \`npm run demo:down\` (add \`-- -v\` to also delete the demo data).`);
