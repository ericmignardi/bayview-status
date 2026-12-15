import { z } from 'zod';

// Uses atob (not Buffer) so this package stays browser-safe for the web app.
const decodedLength = (value: string): number => {
  try {
    return atob(value).length;
  } catch {
    return -1;
  }
};

const base64Key32 = z.string().refine((v) => decodedLength(v) === 32, {
  message: 'must be 32 bytes, base64-encoded (run `npm run setup:env`)',
});

/**
 * Environment variables used by the API and the worker (README "Environment variables").
 * Pure schema: callers pass in `process.env`.
 */
export const serverEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:\/\//, { message: 'must be a postgresql:// connection string' }),
  SESSION_SECRET: z.string().min(32, { message: 'must be at least 32 characters' }),
  APP_ENCRYPTION_KEY: base64Key32,
  ADMIN_EMAIL: z.email().optional(),
  ADMIN_PASSWORD: z.string().min(12).optional(),
  DEMO_MODE: z.stringbool().default(false),
  PUBLIC_BASE_URL: z.url().default('http://localhost:3000'),
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(10),
  RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(14),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TZ: z.string().min(1).default('America/Toronto'),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

/**
 * Parses and validates the environment. On failure, throws an error that names each
 * invalid variable and the problem, but never includes the values (some are secrets).
 */
export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  // `.env` files turn `KEY=` into an empty string; treat that as "not set" so defaults apply.
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const result = serverEnvSchema.safeParse(cleaned);
  if (result.success) return result.data;
  const problems = result.error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
  throw new Error(`Invalid environment configuration:\n${problems}`);
}
