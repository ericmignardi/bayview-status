import {
  monitorTypedConfigSchema,
  type MonitorType,
  type MonitorTypedConfig,
} from '@bayview/shared';
import { dnsDriver } from './dns.js';
import { describeError } from './errors.js';
import { httpDriver } from './http.js';
import { ldapDriver } from './ldap.js';
import { pingDriver } from './ping.js';
import { simulatedDriver } from './simulated.js';
import { tcpDriver } from './tcp.js';
import type { CheckOutcome } from './types.js';

export type { CheckDetails, CheckOutcome, Driver, JsonValue, TlsDetails } from './types.js';
export { describeError, errorCode } from './errors.js';
export { createDnsDriver, type DnsResolver, type DnsResolverFactory } from './dns.js';
export {
  createLdapDriver,
  type LdapClient,
  type LdapClientFactory,
  type LdapStage,
} from './ldap.js';
export { createPingDriver, type PingProbe } from './ping.js';
export { createSimulatedDriver } from './simulated.js';
export { MAX_KEYWORD_BODY_BYTES } from './http.js';

const failure = (message: string, latencyMs: number): CheckOutcome => ({
  ok: false,
  latencyMs,
  message,
  details: {},
});

/**
 * Runs `run` with a hard timeout. When the timeout fires, the signal is aborted (so the
 * driver can close sockets) and a failure is returned at once, whatever the driver does.
 * A driver that throws becomes a failed result: nothing here ever rejects.
 */
export async function withTimeout(
  run: (signal: AbortSignal) => Promise<CheckOutcome>,
  timeoutMs: number,
): Promise<CheckOutcome> {
  const controller = new AbortController();
  const start = performance.now();
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<CheckOutcome>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(failure(`Timed out after ${timeoutMs} ms`, timeoutMs));
    }, timeoutMs);
  });
  try {
    const attempt = Promise.resolve()
      .then(() => run(controller.signal))
      .catch((err: unknown) => failure(describeError(err), Math.round(performance.now() - start)));
    return await Promise.race([attempt, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

function dispatch(
  typed: MonitorTypedConfig,
  secret: string | null,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<CheckOutcome> {
  switch (typed.type) {
    case 'HTTP':
      return httpDriver(typed.config, secret, timeoutMs, signal);
    case 'TCP':
      return tcpDriver(typed.config, secret, timeoutMs, signal);
    case 'DNS':
      return dnsDriver(typed.config, secret, timeoutMs, signal);
    case 'LDAP':
      return ldapDriver(typed.config, secret, timeoutMs, signal);
    case 'PING':
      return pingDriver(typed.config, secret, timeoutMs, signal);
    case 'SIMULATED':
      return simulatedDriver(typed.config, secret, timeoutMs, signal);
  }
}

/** Runs an already-parsed check under the timeout. */
export function runDriver(
  typed: MonitorTypedConfig,
  secret: string | null,
  timeoutMs: number,
): Promise<CheckOutcome> {
  return withTimeout((signal) => dispatch(typed, secret, timeoutMs, signal), timeoutMs);
}

export interface MonitorCheckInput {
  type: MonitorType;
  /** Monitor.config as stored (JSONB); validated here. */
  config: unknown;
  secret: string | null;
  timeoutMs: number;
}

/**
 * Validates the stored config, then runs the check. A config that no longer matches the
 * schema is recorded as a failed check (the worker must never crash on bad data).
 */
export function runMonitorCheck(input: MonitorCheckInput): Promise<CheckOutcome> {
  const parsed = monitorTypedConfigSchema.safeParse({ type: input.type, config: input.config });
  if (!parsed.success) {
    const fields = new Set(
      parsed.error.issues.map((i) => i.path.filter((p) => p !== 'config').join('.') || i.message),
    );
    return Promise.resolve(failure(`Invalid configuration: ${[...fields].join(', ')}`, 0));
  }
  return runDriver(parsed.data, input.secret, input.timeoutMs);
}
