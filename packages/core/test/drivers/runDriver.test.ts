import { createServer, type Server } from 'node:http';
import type { MonitorType } from '@bayview/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMonitorCheck, withTimeout } from '../../src/drivers/index.js';
import type { CheckOutcome } from '../../src/drivers/types.js';
import { close, closedPort, listen } from '../helpers.js';

const ok: CheckOutcome = { ok: true, latencyMs: 1, message: 'fine', details: {} };

describe('withTimeout', () => {
  it('returns the driver result when it finishes in time', async () => {
    await expect(withTimeout(() => Promise.resolve(ok), 1_000)).resolves.toBe(ok);
  });

  it('records "Timed out after N ms" and aborts the signal when the driver hangs', async () => {
    let seen: AbortSignal | undefined;
    const started = Date.now();
    const r = await withTimeout((signal) => {
      seen = signal;
      return new Promise<CheckOutcome>(() => undefined);
    }, 50);
    expect(r).toEqual({ ok: false, latencyMs: 50, message: 'Timed out after 50 ms', details: {} });
    expect(seen?.aborted).toBe(true);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('turns a rejected driver into a failed result', async () => {
    const r = await withTimeout(() => Promise.reject(new Error('driver exploded')), 1_000);
    expect(r).toMatchObject({ ok: false, message: 'driver exploded' });
  });

  it('turns a driver that throws synchronously into a failed result', async () => {
    const r = await withTimeout(() => {
      throw new TypeError('bad config shape');
    }, 1_000);
    expect(r).toMatchObject({ ok: false, message: 'bad config shape' });
  });
});

describe('runMonitorCheck', () => {
  let server: Server;
  let port: number;
  beforeAll(async () => {
    server = createServer((_req, res) => res.end('ok'));
    port = await listen(server);
  });
  afterAll(() => close(server));

  it('records an invalid stored config as a failure naming the fields', async () => {
    const r = await runMonitorCheck({
      type: 'TCP',
      config: { host: '', port: 99999 },
      secret: null,
      timeoutMs: 1_000,
    });
    expect(r).toEqual({
      ok: false,
      latencyMs: 0,
      message: 'Invalid configuration: host, port',
      details: {},
    });
  });

  it('dispatches every monitor type to its driver', async () => {
    const closed = await closedPort();
    const cases: [MonitorType, unknown, string | null, boolean][] = [
      ['HTTP', { url: `http://127.0.0.1:${port}/` }, null, true],
      ['TCP', { host: '127.0.0.1', port }, null, true],
      ['DNS', { name: 'x.test', server: '127.0.0.1' }, null, false],
      ['LDAP', { url: `ldap://127.0.0.1:${closed}`, bindDn: 'CN=x' }, 'pw', false],
      ['PING', { host: '127.0.0.1' }, null, true],
      ['SIMULATED', { forcedOutage: true }, null, false],
    ];
    for (const [type, config, secret, expected] of cases) {
      const r = await runMonitorCheck({ type, config, secret, timeoutMs: 2_000 });
      expect({ type, ok: r.ok }).toEqual({ type, ok: expected });
    }
  });
});
