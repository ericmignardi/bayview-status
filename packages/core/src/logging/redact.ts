/**
 * pino `redact` paths shared by the API and the worker, so secrets never reach the logs
 * even if an object containing them is logged by mistake.
 */
export const LOG_REDACT_PATHS: readonly string[] = [
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.secret',
  '*.secretEnc',
  '*.bindPassword',
  '*.webhookUrl',
  '*.webhookUrlEnc',
  '*.SESSION_SECRET',
  '*.APP_ENCRYPTION_KEY',
  '*.DATABASE_URL',
];

export const LOG_REDACT_CENSOR = '[redacted]';
