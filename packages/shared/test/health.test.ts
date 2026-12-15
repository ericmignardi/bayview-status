import { describe, expect, it } from 'vitest';
import { healthResponseSchema } from '../src/health.js';

describe('healthResponseSchema', () => {
  it('accepts a valid health response', () => {
    const parsed = healthResponseSchema.parse({
      status: 'ok',
      service: 'api',
      uptimeSec: 12,
      time: '2026-12-15T12:00:00.000Z',
    });
    expect(parsed.status).toBe('ok');
  });

  it('rejects a negative uptime and a non-ISO time', () => {
    expect(
      healthResponseSchema.safeParse({ status: 'ok', service: 'api', uptimeSec: -1, time: 'now' })
        .success,
    ).toBe(false);
  });
});
