import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Scheduler, type ScheduledMonitor, type SchedulerOptions } from '../src/scheduler.js';
import { silentLog } from './helpers.js';

const monitor = (id: string, intervalSec = 20, updatedAt = new Date(0)): ScheduledMonitor => ({
  id,
  name: `Monitor ${id}`,
  type: 'SIMULATED',
  config: {},
  secretEnc: null,
  timeoutMs: 1_000,
  intervalSec,
  updatedAt,
});

/** A scheduler whose load() returns `monitors` (mutable) and whose run() is a spy. */
function setup(overrides: Partial<SchedulerOptions> = {}, initial = [monitor('a')]) {
  const state = { monitors: initial };
  const run = vi.fn<(m: ScheduledMonitor) => Promise<unknown>>().mockResolvedValue(undefined);
  const load = vi.fn(() => Promise.resolve(state.monitors));
  const scheduler = new Scheduler({
    load,
    run,
    concurrency: 10,
    log: silentLog,
    random: () => 0.5,
    ...overrides,
  });
  return { scheduler, run, load, state };
}

/** stop() waits on a timer for the grace period; with fake timers it has to be advanced. */
async function stopNow(scheduler: Scheduler) {
  const stopping = scheduler.stop(0);
  await vi.advanceTimersByTimeAsync(0);
  await stopping;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('Scheduler timing', () => {
  it('runs a new monitor within the first 10% of its interval, then every interval', async () => {
    const { scheduler, run } = setup();
    await scheduler.start();
    expect(run).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1_000); // 0.5 × 10% × 20 s
    expect(run).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(19_000);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000); // 20 s after the first run (random 0.5 → no jitter)
    expect(run).toHaveBeenCalledTimes(2);
    await stopNow(scheduler);
  });

  it('keeps the next delay within ±10% of the interval', () => {
    const low = setup({ random: () => 0 }).scheduler;
    const high = setup({ random: () => 0.999999 }).scheduler;
    expect(low.nextDelayMs(60)).toBe(54_000);
    expect(high.nextDelayMs(60)).toBe(66_000);
    expect(setup().scheduler.nextDelayMs(60)).toBe(60_000);
  });
});

describe('Scheduler concurrency', () => {
  it('never runs more than `concurrency` checks at once', async () => {
    const monitors = ['a', 'b', 'c', 'd', 'e'].map((id) => monitor(id));
    let active = 0;
    let peak = 0;
    const { scheduler } = setup(
      {
        concurrency: 2,
        random: () => 0,
        run: async () => {
          active++;
          peak = Math.max(peak, active);
          await new Promise((resolve) => setTimeout(resolve, 500));
          active--;
        },
      },
      monitors,
    );
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(peak).toBe(2);
    await stopNow(scheduler);
  });

  it('never starts a second check for a monitor whose check is still running', async () => {
    const { scheduler, run } = setup({ random: () => 0 });
    run.mockImplementation(() => new Promise(() => undefined)); // hangs forever
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(run).toHaveBeenCalledTimes(1);
    await stopNow(scheduler);
  });

  it('logs a failing run and keeps scheduling', async () => {
    const error = vi.fn();
    const log = { ...silentLog, error, info: vi.fn() } as unknown as typeof silentLog;
    const { scheduler, run } = setup({ log, random: () => 0 });
    run.mockRejectedValueOnce(new Error('database is down'));
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(1);
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ monitorId: 'a' }), 'check failed');
    await vi.advanceTimersByTimeAsync(18_000);
    expect(run).toHaveBeenCalledTimes(2);
    await stopNow(scheduler);
  });
});

describe('Scheduler reload', () => {
  it('picks up added, edited and removed monitors within 10 s', async () => {
    // random 0.5: first check 1 s after scheduling, then exactly every 20 s.
    const { scheduler, run, state } = setup();
    const callsFor = (id: string) => run.mock.calls.filter(([m]) => m.id === id);
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(1_000); // t = 1 s: a runs
    expect(callsFor('a')).toHaveLength(1);

    // Added: the reload at t = 10 s schedules b, which runs 1 s later.
    state.monitors = [monitor('a'), monitor('b')];
    await vi.advanceTimersByTimeAsync(10_000); // t = 11 s
    expect(scheduler.scheduledIds).toEqual(['a', 'b']);
    expect(callsFor('b')).toHaveLength(1);

    // Edited: the reload at t = 20 s runs a at once with the new settings (it was due at 21 s).
    state.monitors = [monitor('a', 30, new Date(1)), monitor('b')];
    await vi.advanceTimersByTimeAsync(9_000); // t = 20 s
    expect(callsFor('a')).toHaveLength(2);
    expect(callsFor('a').at(-1)?.[0].intervalSec).toBe(30);

    // Removed (deleted, disabled or paused): the reload at t = 30 s drops it.
    state.monitors = [monitor('b')];
    await vi.advanceTimersByTimeAsync(10_000); // t = 30 s
    expect(scheduler.scheduledIds).toEqual(['b']);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(callsFor('a')).toHaveLength(2);
    expect(callsFor('b').length).toBeGreaterThan(5);
    await stopNow(scheduler);
  });

  it('keeps the current schedule when loading fails', async () => {
    const { scheduler, load, run } = setup({ random: () => 0 });
    await scheduler.start();
    load.mockRejectedValue(new Error('connection lost'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(scheduler.scheduledIds).toEqual(['a']);
    expect(run.mock.calls.length).toBeGreaterThanOrEqual(3);
    await stopNow(scheduler);
  });
});

describe('Scheduler stop', () => {
  it('waits for running checks, then stops scheduling', async () => {
    let started = 0;
    let finished = 0;
    const { scheduler } = setup({
      random: () => 0,
      run: async () => {
        started++;
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        finished++;
      },
    });
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(1);
    expect(started).toBe(1);

    const stopping = scheduler.stop(10_000);
    await vi.advanceTimersByTimeAsync(2_000);
    await stopping;
    expect(finished).toBe(1);

    await vi.advanceTimersByTimeAsync(120_000);
    expect(started).toBe(1); // nothing new after stop
  });

  it('gives up waiting after the grace period', async () => {
    const { scheduler, run } = setup({ random: () => 0 });
    run.mockImplementation(() => new Promise(() => undefined));
    await scheduler.start();
    await vi.advanceTimersByTimeAsync(1);
    const stopping = scheduler.stop(5_000);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(stopping).resolves.toBeUndefined();
  });
});
