import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { httpConfigSchema, type HttpConfig } from '@bayview/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_KEYWORD_BODY_BYTES, httpDriver } from '../../src/drivers/http.js';
import { close, closedPort, listen, makeTestCert, neverAborted } from '../helpers.js';

function handler(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://x');
  switch (url.pathname) {
    case '/ok':
      res.end('<html><title>osTicket :: Support Ticket System</title></html>');
      return;
    case '/error':
      res.statusCode = 500;
      res.end('boom');
      return;
    case '/redirect':
      res.writeHead(302, { location: '/login' }).end();
      return;
    case '/big':
      // The keyword sits just past the 1 MiB search limit.
      res.end('a'.repeat(MAX_KEYWORD_BODY_BYTES) + 'NEEDLE');
      return;
    case '/slow':
      setTimeout(() => res.end('late'), 5_000).unref();
      return;
    case '/method':
      res.end(req.method);
      return;
    default:
      res.statusCode = 404;
      res.end();
  }
}

const config = (input: Partial<HttpConfig> & { url: string }): HttpConfig =>
  httpConfigSchema.parse(input);
const run = (c: HttpConfig, timeoutMs = 3_000, signal = neverAborted()) =>
  httpDriver(c, null, timeoutMs, signal);

describe('httpDriver (plain HTTP)', () => {
  let server: Server;
  let base: string;
  beforeAll(async () => {
    server = createServer(handler);
    base = `http://127.0.0.1:${await listen(server)}`;
  });
  afterAll(() => close(server));

  it('passes on a 2xx and records the status code', async () => {
    const r = await run(config({ url: `${base}/ok` }));
    expect(r).toMatchObject({ ok: true, message: 'HTTP 200', details: { statusCode: 200 } });
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);
    expect(r.details.tls).toBeUndefined();
  });

  it('fails on a status outside expectedStatus', async () => {
    const r = await run(config({ url: `${base}/error` }));
    expect(r).toMatchObject({ ok: false, message: 'HTTP 500 (expected 200-399)' });
  });

  it('honours a custom expectedStatus', async () => {
    expect((await run(config({ url: `${base}/error`, expectedStatus: '500' }))).ok).toBe(true);
    expect((await run(config({ url: `${base}/ok`, expectedStatus: '201,204' }))).ok).toBe(false);
  });

  it('does not follow redirects; a 302 is inside the default range', async () => {
    const r = await run(config({ url: `${base}/redirect` }));
    expect(r).toMatchObject({ ok: true, details: { statusCode: 302 } });
  });

  it('checks for a keyword in the body', async () => {
    const found = await run(config({ url: `${base}/ok`, keyword: 'osTicket' }));
    expect(found).toMatchObject({ ok: true, details: { keyword: { found: true } } });

    const missing = await run(config({ url: `${base}/ok`, keyword: 'Snipe-IT' }));
    expect(missing).toMatchObject({
      ok: false,
      message: 'HTTP 200, but the keyword was not found',
      details: { keyword: { expected: 'Snipe-IT', found: false } },
    });
  });

  it('only searches the first 1 MiB of the body', async () => {
    const r = await run(config({ url: `${base}/big`, keyword: 'NEEDLE' }));
    expect(r.ok).toBe(false);
  });

  it('sends HEAD when asked', async () => {
    const r = await run(config({ url: `${base}/method`, method: 'HEAD' }));
    expect(r.ok).toBe(true);
  });

  it('fails cleanly when nothing is listening', async () => {
    const r = await run(config({ url: `http://127.0.0.1:${await closedPort()}/` }));
    expect(r).toMatchObject({ ok: false, message: 'Connection refused (ECONNREFUSED)' });
  });

  it('gives up when the signal aborts', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    const started = Date.now();
    const r = await run(config({ url: `${base}/slow` }), 10_000, controller.signal);
    expect(r.ok).toBe(false);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('times out on slow headers', async () => {
    const r = await run(config({ url: `${base}/slow` }), 200);
    expect(r).toMatchObject({ ok: false });
    expect(r.message).toMatch(/Timed out/);
  });
});

describe('httpDriver (HTTPS)', () => {
  let server: ReturnType<typeof createHttpsServer>;
  let base: string;
  let cert: string;
  beforeAll(async () => {
    const pems = await makeTestCert();
    cert = pems.cert;
    server = createHttpsServer({ cert: pems.cert, key: pems.key }, handler);
    base = `https://localhost:${await listen(server)}`;
  });
  afterAll(() => close(server));

  it('rejects an untrusted certificate by default', async () => {
    const r = await run(config({ url: `${base}/ok` }));
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/TLS certificate/);
  });

  it('trusts the uploaded CA certificate and records validTo', async () => {
    const r = await run(config({ url: `${base}/ok`, caCert: cert }));
    expect(r.ok).toBe(true);
    expect(r.details.tls).toMatchObject({ subject: 'localhost', issuer: 'localhost' });
    const validTo = new Date((r.details.tls as { validTo: string }).validTo);
    const days = (validTo.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29);
    expect(days).toBeLessThan(31);
  });

  it('skips verification when verifyTls is off, but still records the certificate', async () => {
    const r = await run(config({ url: `${base}/ok`, verifyTls: false }));
    expect(r.ok).toBe(true);
    expect(r.details.tls).toBeDefined();
  });
});
