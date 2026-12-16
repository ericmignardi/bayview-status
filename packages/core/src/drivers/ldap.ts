import { connect as netConnect } from 'node:net';
import { connect as tlsConnect, type PeerCertificate, type TLSSocket } from 'node:tls';
import type { LdapConfig } from '@bayview/shared';
import { Client, ResultCodeError, SizeLimitExceededError, type ClientOptions } from 'ldapts';
import { describeError } from './errors.js';
import { elapsedMs, tlsDetails, type CheckDetails, type Driver } from './types.js';

/** The parts of ldapts' Client the driver uses, so tests can swap it. */
export type LdapClient = Pick<Client, 'bind' | 'search' | 'unbind'>;
export type LdapClientFactory = (options: ClientOptions) => LdapClient;

/**
 * Where an LDAP check failed. DRILL-04 relies on this to tell a certificate problem
 * ("tls") from a wrong or expired password ("bind").
 */
export type LdapStage = 'connect' | 'tls' | 'bind' | 'search';

const SEARCH_SIZE_LIMIT = 5;

/**
 * LDAP(S) check: connect (+ TLS for ldaps://), simple bind as the service account, then an
 * optional search. The server certificate is captured from the same connection.
 */
export function createLdapDriver(
  factory: LdapClientFactory = (options) => new Client(options),
): Driver<LdapConfig> {
  return async (config, secret, timeoutMs, signal) => {
    const start = performance.now();
    const isLdaps = config.url.startsWith('ldaps://');
    const details: CheckDetails = { stage: 'connect' };
    const fail = (stage: LdapStage, message: string) => {
      details.stage = stage;
      return { ok: false, latencyMs: elapsedMs(start), message, details };
    };

    if (!secret) return fail('bind', 'No bind password saved');

    // Track how far the connection got, and grab the certificate after the handshake.
    let connected = false;
    let peerCert: PeerCertificate | undefined;
    const client = factory({
      url: config.url,
      timeout: timeoutMs,
      connectTimeout: timeoutMs,
      ...(isLdaps
        ? {
            tlsOptions: {
              ...(config.caCert ? { ca: config.caCert } : {}),
              ...(config.tlsServername ? { servername: config.tlsServername } : {}),
            },
          }
        : {}),
      createConnection: ((...args: Parameters<typeof netConnect>) => {
        const socket = netConnect(...args);
        socket.once('connect', () => (connected = true));
        return socket;
      }) as typeof netConnect,
      createSecureConnection: ((...args: Parameters<typeof tlsConnect>) => {
        const socket: TLSSocket = tlsConnect(...args);
        socket.once('secureConnect', () => {
          connected = true;
          peerCert = socket.getPeerCertificate();
        });
        return socket;
      }) as typeof tlsConnect,
    });

    const onAbort = () => void client.unbind().catch(() => undefined);
    signal.addEventListener('abort', onAbort, { once: true });
    const recordTls = () => {
      const tls = peerCert ? tlsDetails(peerCert) : undefined;
      if (tls) details.tls = tls;
    };

    try {
      try {
        await client.bind(config.bindDn, secret);
      } catch (err) {
        recordTls();
        if (!connected) return fail(isLdaps ? 'tls' : 'connect', describeError(err));
        return fail('bind', `Bind failed: ${ldapMessage(err)}`);
      }
      recordTls();

      let entries: number | undefined;
      if (config.searchBase) {
        try {
          const { searchEntries } = await client.search(config.searchBase, {
            scope: config.searchFilter ? 'sub' : 'base',
            filter: config.searchFilter ?? '(objectClass=*)',
            attributes: ['1.1'], // no attributes: we only need to know entries exist
            sizeLimit: SEARCH_SIZE_LIMIT,
          });
          entries = details.searchEntries = searchEntries.length;
          if (entries === 0) return fail('search', 'Search returned no entries');
        } catch (err) {
          if (err instanceof SizeLimitExceededError) {
            entries = details.searchEntries = SEARCH_SIZE_LIMIT;
          } else {
            return fail('search', `Search failed: ${ldapMessage(err)}`);
          }
        }
      }

      details.stage = config.searchBase ? 'search' : 'bind';
      // '+' only when the search stopped at its size limit: there may be more entries.
      const more = entries !== undefined && entries >= SEARCH_SIZE_LIMIT ? '+' : '';
      const found = entries === undefined ? '' : `, search found ${entries}${more}`;
      return { ok: true, latencyMs: elapsedMs(start), message: `Bind OK${found}`, details };
    } finally {
      signal.removeEventListener('abort', onAbort);
      await client.unbind().catch(() => undefined);
    }
  };
}

/** LDAP result errors carry the server's diagnostic (AD: "... data 52e ..."); keep it. */
function ldapMessage(err: unknown): string {
  if (err instanceof ResultCodeError) {
    return `${err.message.trim() || err.name} (LDAP result ${err.code})`;
  }
  return describeError(err);
}

export const ldapDriver = createLdapDriver();
