import { describe, expect, it } from 'vitest';
import { parseServerEnv } from '../src/env.js';

const validKey = Buffer.alloc(32, 7).toString('base64');
const sessionSecret = 's'.repeat(48);

const valid = {
  DATABASE_URL: 'postgresql://bayview:bayview@localhost:5433/bayview_status',
  SESSION_SECRET: sessionSecret,
  APP_ENCRYPTION_KEY: validKey,
};

describe('parseServerEnv', () => {
  it('applies the documented defaults', () => {
    const env = parseServerEnv(valid);
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      DEMO_MODE: false,
      API_HOST: '127.0.0.1',
      API_PORT: 4000,
      WORKER_CONCURRENCY: 10,
      RETENTION_DAYS: 14,
      LOG_LEVEL: 'info',
      TZ: 'America/Toronto',
    });
  });

  it('coerces strings from process.env', () => {
    const env = parseServerEnv({ ...valid, DEMO_MODE: 'true', API_PORT: '3000' });
    expect(env.DEMO_MODE).toBe(true);
    expect(env.API_PORT).toBe(3000);
  });

  it('treats empty strings from .env as unset', () => {
    const env = parseServerEnv({ ...valid, ADMIN_PASSWORD: '', API_PORT: '' });
    expect(env.ADMIN_PASSWORD).toBeUndefined();
    expect(env.API_PORT).toBe(4000);
  });

  it('rejects an encryption key that is not 32 bytes', () => {
    expect(() =>
      parseServerEnv({ ...valid, APP_ENCRYPTION_KEY: Buffer.alloc(16).toString('base64') }),
    ).toThrow(/APP_ENCRYPTION_KEY/);
  });

  it('names missing variables but never echoes secret values', () => {
    const shortSecret = 'tooshort-but-secret';
    let message = '';
    try {
      parseServerEnv({ ...valid, SESSION_SECRET: shortSecret, DATABASE_URL: undefined });
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toMatch(/SESSION_SECRET/);
    expect(message).toMatch(/DATABASE_URL/);
    expect(message).not.toContain(shortSecret);
  });
});
