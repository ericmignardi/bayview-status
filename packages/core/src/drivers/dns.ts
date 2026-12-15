import { Resolver } from 'node:dns/promises';
import type { DnsConfig, DnsRecordType } from '@bayview/shared';
import { describeError } from './errors.js';
import { elapsedMs, type Driver } from './types.js';

/** The parts of node's Resolver the DNS driver uses, so tests can pass a fake. */
export type DnsResolver = Pick<
  Resolver,
  | 'setServers'
  | 'cancel'
  | 'resolve4'
  | 'resolve6'
  | 'resolveCname'
  | 'resolveMx'
  | 'resolveSrv'
  | 'resolveTxt'
>;

export type DnsResolverFactory = (timeoutMs: number) => DnsResolver;

const defaultFactory: DnsResolverFactory = (timeoutMs) =>
  new Resolver({ timeout: timeoutMs, tries: 1 });

/** Every record type as plain strings, so answers can be stored and compared. */
async function lookup(resolver: DnsResolver, name: string, type: DnsRecordType) {
  switch (type) {
    case 'A':
      return resolver.resolve4(name);
    case 'AAAA':
      return resolver.resolve6(name);
    case 'CNAME':
      return resolver.resolveCname(name);
    case 'MX':
      return (await resolver.resolveMx(name)).map((r) => `${r.priority} ${r.exchange}`);
    case 'SRV':
      return (await resolver.resolveSrv(name)).map(
        (r) => `${r.priority} ${r.weight} ${r.port} ${r.name}`,
      );
    case 'TXT':
      return (await resolver.resolveTxt(name)).map((chunks) => chunks.join(''));
  }
}

const normalise = (value: string) => value.trim().toLowerCase().replace(/\.$/, '');

/** Asks the configured DNS server (not the OS resolver) for one record. */
export function createDnsDriver(factory: DnsResolverFactory = defaultFactory): Driver<DnsConfig> {
  return async (config, _secret, timeoutMs, signal) => {
    const start = performance.now();
    const resolver = factory(timeoutMs);
    resolver.setServers([config.server]);
    const onAbort = () => resolver.cancel();
    signal.addEventListener('abort', onAbort, { once: true });

    const base = { server: config.server, recordType: config.recordType };
    try {
      const answers = await lookup(resolver, config.name, config.recordType);
      const latencyMs = elapsedMs(start);
      const details = { ...base, answers };
      if (answers.length === 0) {
        return { ok: false, latencyMs, message: `No ${config.recordType} records`, details };
      }
      const expected = config.expected;
      if (expected && !answers.some((a) => normalise(a) === normalise(expected))) {
        return {
          ok: false,
          latencyMs,
          message: `Expected ${expected}, got ${answers.join(', ')}`,
          details,
        };
      }
      return {
        ok: true,
        latencyMs,
        message: `${config.recordType} ${answers.join(', ')}`,
        details,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: elapsedMs(start),
        message: describeError(err),
        details: { ...base, answers: [] },
      };
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  };
}

export const dnsDriver = createDnsDriver();
