import type { SimulatedConfig } from '@bayview/shared';
import type { Driver } from './types.js';

/**
 * Demo-mode check: no network. Fails while `forcedOutage` is set ("Simulate outage"), and
 * otherwise fails at random with `failureProbability`. `random` is injectable for tests.
 */
export function createSimulatedDriver(random: () => number = Math.random): Driver<SimulatedConfig> {
  return (config) => {
    // Plausible LAN latency, 20–119 ms.
    const latencyMs = 20 + Math.floor(random() * 100);
    if (config.forcedOutage) {
      return Promise.resolve({
        ok: false,
        latencyMs,
        message: 'Simulated outage',
        details: { simulated: true, forced: true },
      });
    }
    const failed = random() < config.failureProbability;
    return Promise.resolve({
      ok: !failed,
      latencyMs,
      message: failed ? 'Simulated failure' : 'Simulated OK',
      details: { simulated: true },
    });
  };
}

export const simulatedDriver = createSimulatedDriver();
