import { describe, expect, it } from 'vitest';
import {
  SESSION_IDLE_MS,
  generateSessionToken,
  hashSessionToken,
  isSessionExpired,
  sessionExpiresAt,
  shouldTouchSession,
} from '../src/auth/session.js';

const now = new Date('2026-12-15T12:00:00Z');
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);

describe('session tokens', () => {
  it('are 32 random bytes, base64url', () => {
    const token = generateSessionToken();
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(generateSessionToken()).not.toEqual(token);
  });

  it('hash to a stable 64-char hex id that differs from the token', () => {
    const token = generateSessionToken();
    const id = hashSessionToken(token);
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionToken(token)).toEqual(id);
    expect(id).not.toContain(token);
  });
});

describe('session expiry', () => {
  it('expires 8 hours after the last activity', () => {
    expect(sessionExpiresAt(now).getTime() - now.getTime()).toBe(SESSION_IDLE_MS);
    expect(SESSION_IDLE_MS).toBe(8 * 60 * 60 * 1000);
  });

  it.each([
    ['one minute left', 1, false],
    ['exactly now', 0, true],
    ['one minute ago', -1, true],
  ])('expiresAt %s → expired=%s', (_label, minutesLeft, expected) => {
    const expiresAt = new Date(now.getTime() + minutesLeft * 60_000);
    expect(isSessionExpired({ expiresAt }, now)).toBe(expected);
  });

  it('touches the session at most once a minute', () => {
    expect(shouldTouchSession({ lastSeenAt: minutesAgo(0.5) }, now)).toBe(false);
    expect(shouldTouchSession({ lastSeenAt: minutesAgo(1) }, now)).toBe(true);
    expect(shouldTouchSession({ lastSeenAt: minutesAgo(30) }, now)).toBe(true);
  });
});
