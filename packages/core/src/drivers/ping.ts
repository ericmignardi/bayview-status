import type { PingConfig } from '@bayview/shared';
import ping from 'ping';
import { describeError } from './errors.js';
import { elapsedMs, type Driver } from './types.js';

export type PingProbe = typeof ping.promise.probe;

/**
 * ICMP echo through the system `ping` command (Windows and Linux), via the `ping` package.
 * It spawns ping without a shell, and the host is validated by the shared schema.
 * The system command only takes whole seconds; runDriver still enforces timeoutMs.
 */
export function createPingDriver(probe: PingProbe = ping.promise.probe): Driver<PingConfig> {
  return async (config, _secret, timeoutMs) => {
    const start = performance.now();
    try {
      const res = await probe(config.host, {
        timeout: Math.max(1, Math.ceil(timeoutMs / 1000)),
        min_reply: 1,
      });
      const details = { address: res.numeric_host || null, packetLoss: Number(res.packetLoss) };
      if (!res.alive) {
        return { ok: false, latencyMs: elapsedMs(start), message: 'No reply', details };
      }
      const rtt = Number(res.time);
      const latencyMs = Number.isFinite(rtt) ? Math.round(rtt) : elapsedMs(start);
      return { ok: true, latencyMs, message: `Reply in ${latencyMs} ms`, details };
    } catch (err) {
      return { ok: false, latencyMs: elapsedMs(start), message: describeError(err), details: {} };
    }
  };
}

export const pingDriver = createPingDriver();
