import { connect } from 'node:net';
import type { TcpConfig } from '@bayview/shared';
import { describeError } from './errors.js';
import { elapsedMs, type Driver } from './types.js';

/** Opens a TCP connection and closes it straight away. */
export const tcpDriver: Driver<TcpConfig> = (config, _secret, timeoutMs, signal) =>
  new Promise((resolve) => {
    const start = performance.now();
    const socket = connect({ host: config.host, port: config.port, timeout: timeoutMs });

    let done = false;
    const finish = (ok: boolean, message: string) => {
      if (done) return;
      done = true;
      const remoteAddress = socket.remoteAddress ?? null;
      socket.destroy();
      signal.removeEventListener('abort', onAbort);
      resolve({ ok, latencyMs: elapsedMs(start), message, details: { remoteAddress } });
    };
    const onAbort = () => finish(false, 'Aborted');

    if (signal.aborted) return finish(false, 'Aborted');
    signal.addEventListener('abort', onAbort, { once: true });
    socket.once('connect', () => finish(true, `Port ${config.port} open`));
    socket.once('timeout', () => finish(false, `Timed out after ${timeoutMs} ms`));
    socket.once('error', (err) => finish(false, describeError(err)));
  });
