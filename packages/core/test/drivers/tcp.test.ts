import { createServer, type Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tcpDriver } from '../../src/drivers/tcp.js';
import { close, closedPort, listen, neverAborted } from '../helpers.js';

describe('tcpDriver', () => {
  let server: Server;
  let port: number;
  beforeAll(async () => {
    server = createServer((socket) => socket.end());
    port = await listen(server);
  });
  afterAll(() => close(server));

  it('passes when the port accepts a connection', async () => {
    const r = await tcpDriver({ host: '127.0.0.1', port }, null, 2_000, neverAborted());
    expect(r).toMatchObject({
      ok: true,
      message: `Port ${port} open`,
      details: { remoteAddress: '127.0.0.1' },
    });
  });

  it('fails with a clear message when the port is closed', async () => {
    const r = await tcpDriver(
      { host: '127.0.0.1', port: await closedPort() },
      null,
      2_000,
      neverAborted(),
    );
    expect(r).toMatchObject({ ok: false, message: 'Connection refused (ECONNREFUSED)' });
  });

  it('stops when the signal aborts', async () => {
    const controller = new AbortController();
    controller.abort();
    // 192.0.2.1 is TEST-NET-1: never routable, so without the abort this would hang.
    const r = await tcpDriver({ host: '192.0.2.1', port: 9 }, null, 10_000, controller.signal);
    expect(r).toMatchObject({ ok: false, message: 'Aborted' });
  });
});
