import { describe, expect, it, vi } from 'vitest';
import { createPingDriver, type PingProbe } from '../../src/drivers/ping.js';
import { createSimulatedDriver } from '../../src/drivers/simulated.js';
import { neverAborted } from '../helpers.js';

type PingResponse = Awaited<ReturnType<PingProbe>>;
// The ping package types time and packetLoss as numbers, but at runtime it returns strings
// such as 'unknown' and '100.000'; the driver copes with both, so the fake sends strings.
const response = (overrides: Record<string, unknown>): PingResponse =>
  ({
    inputHost: '192.0.2.10',
    host: '192.0.2.10',
    numeric_host: '192.0.2.10',
    alive: true,
    output: '',
    time: 4.6,
    times: [4.6],
    min: '4.6',
    max: '4.6',
    avg: '4.6',
    packetLoss: '0.000',
    stddev: '0',
    ...overrides,
  }) as unknown as PingResponse;

describe('pingDriver', () => {
  it('passes on a reply and uses the round-trip time as latency', async () => {
    const probe = vi.fn<PingProbe>().mockResolvedValue(response({}));
    const r = await createPingDriver(probe)({ host: '192.0.2.10' }, null, 2_500, neverAborted());
    expect(probe).toHaveBeenCalledWith('192.0.2.10', { timeout: 3, min_reply: 1 });
    expect(r).toEqual({
      ok: true,
      latencyMs: 5,
      message: 'Reply in 5 ms',
      details: { address: '192.0.2.10', packetLoss: 0 },
    });
  });

  it('fails when there is no reply', async () => {
    const probe = vi
      .fn<PingProbe>()
      .mockResolvedValue(response({ alive: false, time: 'unknown', packetLoss: '100.000' }));
    const r = await createPingDriver(probe)({ host: '192.0.2.10' }, null, 1_000, neverAborted());
    expect(r).toMatchObject({ ok: false, message: 'No reply', details: { packetLoss: 100 } });
  });

  it('falls back to wall-clock latency when the RTT is unknown', async () => {
    const probe = vi.fn<PingProbe>().mockResolvedValue(response({ time: 'unknown' }));
    const r = await createPingDriver(probe)({ host: 'x' }, null, 1_000, neverAborted());
    expect(r.ok).toBe(true);
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('turns a spawn error into a failed result', async () => {
    const probe = vi
      .fn<PingProbe>()
      .mockRejectedValue(Object.assign(new Error('spawn ping ENOENT'), { code: 'ENOENT' }));
    const r = await createPingDriver(probe)({ host: 'x' }, null, 1_000, neverAborted());
    expect(r).toMatchObject({ ok: false, message: 'spawn ping ENOENT' });
  });

  it('pings 127.0.0.1 with the real system command', async () => {
    const r = await createPingDriver()({ host: '127.0.0.1' }, null, 2_000, neverAborted());
    expect(r.ok).toBe(true);
  });
});

describe('simulatedDriver', () => {
  const run = (random: number, config: { failureProbability: number; forcedOutage: boolean }) =>
    createSimulatedDriver(() => random)(config, null, 1_000, neverAborted());

  it('fails every check while an outage is forced', async () => {
    const r = await run(0.99, { failureProbability: 0, forcedOutage: true });
    expect(r).toEqual({
      ok: false,
      latencyMs: 20 + 99,
      message: 'Simulated outage',
      details: { simulated: true, forced: true },
    });
  });

  it('fails when the random draw is under failureProbability', async () => {
    expect((await run(0.1, { failureProbability: 0.2, forcedOutage: false })).ok).toBe(false);
    expect((await run(0.3, { failureProbability: 0.2, forcedOutage: false })).ok).toBe(true);
  });

  it('never fails with probability 0', async () => {
    const r = await run(0, { failureProbability: 0, forcedOutage: false });
    expect(r).toMatchObject({ ok: true, message: 'Simulated OK', latencyMs: 20 });
  });
});
