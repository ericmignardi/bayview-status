import { parseServerEnv } from '@bayview/shared';
import { buildApp } from './app.js';

let env;
try {
  env = parseServerEnv(process.env);
} catch (err) {
  // The message lists variable names only, never their values.
  console.error((err as Error).message);
  console.error('Run `npm run setup:env` to create .env.');
  process.exit(1);
}

const app = buildApp({ logLevel: env.LOG_LEVEL });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, 'shutting down');
    void app.close().then(() => process.exit(0));
  });
}

try {
  await app.listen({ host: env.API_HOST, port: env.API_PORT });
} catch (err) {
  app.log.error(err, 'failed to start');
  process.exit(1);
}
