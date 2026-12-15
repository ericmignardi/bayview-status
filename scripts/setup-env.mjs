// Creates .env from .env.example and fills SESSION_SECRET and APP_ENCRYPTION_KEY with
// random values. Never prints the generated secrets.
//
// Usage: npm run setup:env            (refuses to overwrite an existing .env)
//        npm run setup:env -- --force (overwrite; saved encrypted secrets become unreadable)
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const examplePath = join(root, '.env.example');
const envPath = join(root, '.env');
const force = process.argv.includes('--force');

if (existsSync(envPath) && !force) {
  console.log('.env already exists; leaving it unchanged.');
  console.log('To regenerate it, run: npm run setup:env -- --force');
  console.log('(Warning: a new APP_ENCRYPTION_KEY makes previously saved secrets unreadable.)');
  process.exit(0);
}

const generated = {
  SESSION_SECRET: randomBytes(48).toString('base64url'),
  APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
};

let content = readFileSync(examplePath, 'utf8');
for (const [key, value] of Object.entries(generated)) {
  const line = new RegExp(`^${key}=.*$`, 'm');
  if (!line.test(content)) {
    console.error(`.env.example has no ${key}= line; cannot continue.`);
    process.exit(1);
  }
  content = content.replace(line, `${key}=${value}`);
}

writeFileSync(envPath, content, { mode: 0o600 });
console.log(
  `${force ? 'Overwrote' : 'Created'} .env with new ${Object.keys(generated).join(' and ')} (values not shown).`,
);
console.log('Set ADMIN_PASSWORD in .env (12+ characters) before seeding in Phase 1.');
