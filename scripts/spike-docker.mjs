// Runs spike-reachability.mjs inside a throwaway node:24-alpine container, so we can
// compare what Docker can reach with what Windows can reach. The container is removed
// afterwards (--rm) and the scripts folder is mounted read-only.
import { spawnSync } from 'node:child_process';

const scriptsDir = import.meta.dirname;
const result = spawnSync(
  'docker',
  [
    'run',
    '--rm',
    '-v',
    `${scriptsDir}:/spike:ro`,
    'node:24-alpine',
    'node',
    '/spike/spike-reachability.mjs',
    ...process.argv.slice(2),
  ],
  { stdio: 'inherit' },
);

if (result.error) {
  console.error(`Could not start docker: ${result.error.message}. Is Docker Desktop running?`);
  process.exit(1);
}
process.exit(result.status ?? 1);
