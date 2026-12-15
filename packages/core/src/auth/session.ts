import { createHash, randomBytes } from 'node:crypto';

/** Sessions end after 8 hours without a request (PRD US-01). */
export const SESSION_IDLE_MS = 8 * 60 * 60 * 1000;

/** Write lastSeenAt/expiresAt at most once a minute, not on every request. */
export const SESSION_TOUCH_INTERVAL_MS = 60 * 1000;

export const SESSION_COOKIE_NAME = 'bvs_session';

/** A new random session token (32 bytes, base64url). This goes in the cookie only. */
export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * The database key for a token: SHA-256, hex. The raw token is never stored, so
 * someone who reads the Session table still can't sign in as anyone.
 */
export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function sessionExpiresAt(now: Date): Date {
  return new Date(now.getTime() + SESSION_IDLE_MS);
}

export function isSessionExpired(session: { expiresAt: Date }, now: Date): boolean {
  return session.expiresAt.getTime() <= now.getTime();
}

/** True when the sliding expiry should be pushed forward on this request. */
export function shouldTouchSession(session: { lastSeenAt: Date }, now: Date): boolean {
  return now.getTime() - session.lastSeenAt.getTime() >= SESSION_TOUCH_INTERVAL_MS;
}
