import type { PeerCertificate } from 'node:tls';

/** A value that survives JSON (stored in CheckResult.details JSONB). */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue | undefined };

export type CheckDetails = { [key: string]: JsonValue | undefined };

/** The outcome of one check. Never contains secrets. */
export interface CheckOutcome {
  ok: boolean;
  latencyMs: number;
  /** Short, human-readable; shown to staff (never on public pages). */
  message: string;
  details: CheckDetails;
}

/**
 * Every driver has this shape (PLAN Phase 2). `secret` is the decrypted secret, if the
 * monitor type has one (LDAP bind password). `signal` aborts when the timeout fires, so a
 * driver can close its sockets; `runDriver` enforces the timeout either way.
 */
export type Driver<Config> = (
  config: Config,
  secret: string | null,
  timeoutMs: number,
  signal: AbortSignal,
) => Promise<CheckOutcome>;

/** The certificate facts recorded for HTTPS and LDAPS (US-06 shows expiry). */
export interface TlsDetails extends CheckDetails {
  validTo: string;
  validFrom: string;
  subject: string | null;
  issuer: string | null;
}

export function tlsDetails(cert: PeerCertificate): TlsDetails | undefined {
  // getPeerCertificate() returns {} when there is no certificate.
  if (!cert.valid_to) return undefined;
  return {
    validTo: new Date(cert.valid_to).toISOString(),
    validFrom: new Date(cert.valid_from).toISOString(),
    subject: firstValue(cert.subject?.CN),
    issuer: firstValue(cert.issuer?.CN),
  };
}

function firstValue(value: string | string[] | undefined): string | null {
  if (value === undefined) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

/** Milliseconds since `start` (from performance.now()), rounded. */
export function elapsedMs(start: number): number {
  return Math.max(0, Math.round(performance.now() - start));
}
