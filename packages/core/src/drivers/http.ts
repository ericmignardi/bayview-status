import type { Socket } from 'node:net';
import { TLSSocket, type PeerCertificate } from 'node:tls';
import { parseStatusRanges, type HttpConfig } from '@bayview/shared';
import { Agent, buildConnector, request } from 'undici';
import { describeError } from './errors.js';
import { elapsedMs, tlsDetails, type CheckDetails, type Driver } from './types.js';

/** Only this much of the body is searched for the keyword, so a huge page can't eat memory. */
export const MAX_KEYWORD_BODY_BYTES = 1024 * 1024;

const USER_AGENT = 'BayviewStatus/0.1 (+uptime check)';

/**
 * HTTP(S) check. Redirects are not followed: a 3xx counts against `expectedStatus`
 * (200–399 by default), so a login page that redirects is still "up".
 */
export const httpDriver: Driver<HttpConfig> = async (config, _secret, timeoutMs, signal) => {
  const start = performance.now();
  const ranges = parseStatusRanges(config.expectedStatus) ?? [[200, 399]];

  // A custom connector so we can read the server certificate off the TLS socket.
  let peerCert: PeerCertificate | undefined;
  const baseConnect = buildConnector({
    rejectUnauthorized: config.verifyTls,
    ...(config.caCert ? { ca: config.caCert } : {}),
    timeout: timeoutMs,
  });
  const agent = new Agent({
    connections: 1,
    pipelining: 0,
    connect(options, callback) {
      baseConnect(options, (...args) => {
        const socket: Socket | TLSSocket | null = args[1];
        if (socket instanceof TLSSocket) peerCert = socket.getPeerCertificate();
        callback(...args);
      });
    },
  });

  const details: CheckDetails = {};
  const withTls = () => {
    const tls = peerCert ? tlsDetails(peerCert) : undefined;
    if (tls) details.tls = tls;
    return details;
  };

  try {
    const res = await request(config.url, {
      method: config.method,
      dispatcher: agent,
      signal,
      headers: { 'user-agent': USER_AGENT },
      headersTimeout: timeoutMs,
      bodyTimeout: timeoutMs,
    });
    details.statusCode = res.statusCode;

    let keywordFound: boolean | undefined;
    if (config.keyword && config.method === 'GET') {
      const body = await readCapped(res.body, MAX_KEYWORD_BODY_BYTES);
      keywordFound = body.includes(config.keyword);
      details.keyword = { expected: config.keyword, found: keywordFound };
    } else {
      await res.body.dump();
    }

    const latencyMs = elapsedMs(start);
    const statusOk = ranges.some(([low, high]) => res.statusCode >= low && res.statusCode <= high);
    if (!statusOk) {
      return {
        ok: false,
        latencyMs,
        message: `HTTP ${res.statusCode} (expected ${config.expectedStatus})`,
        details: withTls(),
      };
    }
    if (keywordFound === false) {
      return {
        ok: false,
        latencyMs,
        message: `HTTP ${res.statusCode}, but the keyword was not found`,
        details: withTls(),
      };
    }
    return { ok: true, latencyMs, message: `HTTP ${res.statusCode}`, details: withTls() };
  } catch (err) {
    return {
      ok: false,
      latencyMs: elapsedMs(start),
      message: describeError(err),
      details: withTls(),
    };
  } finally {
    agent.destroy().catch(() => undefined);
  }
};

async function readCapped(body: AsyncIterable<Uint8Array>, maxBytes: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    const buf = Buffer.from(chunk);
    chunks.push(buf.subarray(0, maxBytes - size));
    size += buf.length;
    if (size >= maxBytes) break; // leaving the loop destroys the stream
  }
  return Buffer.concat(chunks).toString('utf8');
}
