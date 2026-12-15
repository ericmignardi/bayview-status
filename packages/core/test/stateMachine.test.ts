import type { MonitorStatus } from '@bayview/shared';
import { describe, expect, it } from 'vitest';
import { applyResult, pause, resume, type MonitorState } from '../src/status/stateMachine.js';

const monitor = (
  status: MonitorStatus,
  consecutiveFailures = 0,
  consecutiveSuccesses = 0,
  thresholds: { failureThreshold?: number; recoveryThreshold?: number } = {},
): MonitorState => ({
  status,
  consecutiveFailures,
  consecutiveSuccesses,
  failureThreshold: thresholds.failureThreshold ?? 2,
  recoveryThreshold: thresholds.recoveryThreshold ?? 2,
});

/** Feeds a sequence of results through the state machine; returns the status after each. */
function run(start: MonitorState, results: boolean[]): MonitorStatus[] {
  let state = start;
  return results.map((ok) => {
    const t = applyResult(state, { ok });
    state = {
      ...state,
      status: t.nextStatus,
      consecutiveFailures: t.consecutiveFailures,
      consecutiveSuccesses: t.consecutiveSuccesses,
    };
    return t.nextStatus;
  });
}

describe('applyResult: one step (default thresholds 2/2)', () => {
  // [from, failures, successes, ok] → [next, failures, successes, changed]
  const table: [MonitorStatus, number, number, boolean, MonitorStatus, number, number, boolean][] =
    [
      // PENDING
      ['PENDING', 0, 0, true, 'PENDING', 0, 1, false],
      ['PENDING', 0, 1, true, 'UP', 0, 2, true],
      ['PENDING', 0, 0, false, 'PENDING', 1, 0, false],
      ['PENDING', 1, 0, false, 'DOWN', 2, 0, true],
      ['PENDING', 1, 0, true, 'PENDING', 0, 1, false], // success resets the failure count
      // UP
      ['UP', 0, 5, true, 'UP', 0, 6, false],
      ['UP', 0, 5, false, 'UP', 1, 0, false], // one failure isn't enough
      ['UP', 1, 0, false, 'DOWN', 2, 0, true],
      ['UP', 1, 0, true, 'UP', 0, 1, false], // a flap resets the count
      // DOWN
      ['DOWN', 3, 0, false, 'DOWN', 4, 0, false],
      ['DOWN', 3, 0, true, 'DOWN', 0, 1, false], // one success isn't enough
      ['DOWN', 0, 1, true, 'UP', 0, 2, true],
      ['DOWN', 0, 1, false, 'DOWN', 1, 0, false],
      // PAUSED ignores results
      ['PAUSED', 0, 0, false, 'PAUSED', 0, 0, false],
      ['PAUSED', 0, 0, true, 'PAUSED', 0, 0, false],
    ];

  it.each(table)(
    '%s (f=%i, s=%i) + ok=%s → %s (f=%i, s=%i), changed=%s',
    (from, f, s, ok, next, nf, ns, changed) => {
      expect(applyResult(monitor(from, f, s), { ok })).toEqual({
        nextStatus: next,
        consecutiveFailures: nf,
        consecutiveSuccesses: ns,
        changed,
      });
    },
  );
});

describe('applyResult: sequences', () => {
  it('PENDING → UP after recoveryThreshold successes', () => {
    expect(run(monitor('PENDING'), [true, true])).toEqual(['PENDING', 'UP']);
  });

  it('UP → DOWN after failureThreshold failures, then back after recoveryThreshold', () => {
    expect(run(monitor('UP'), [false, false, false, true, true])).toEqual([
      'UP',
      'DOWN',
      'DOWN',
      'DOWN',
      'UP',
    ]);
  });

  it('alternating results never change status', () => {
    expect(run(monitor('UP'), [false, true, false, true, false])).toEqual(
      Array<MonitorStatus>(5).fill('UP'),
    );
  });

  it('honours custom thresholds (fail fast, recover slowly)', () => {
    const start = monitor('UP', 0, 0, { failureThreshold: 1, recoveryThreshold: 3 });
    expect(run(start, [false, true, true, true])).toEqual(['DOWN', 'DOWN', 'DOWN', 'UP']);
  });
});

describe('pause / resume', () => {
  it.each<MonitorStatus>(['PENDING', 'UP', 'DOWN'])('%s → PAUSED with counters reset', (s) => {
    expect(pause({ status: s })).toEqual({
      nextStatus: 'PAUSED',
      consecutiveFailures: 0,
      consecutiveSuccesses: 0,
      changed: true,
    });
  });

  it('pausing a paused monitor is not a change', () => {
    expect(pause({ status: 'PAUSED' }).changed).toBe(false);
  });

  it('PAUSED → PENDING on resume', () => {
    expect(resume({ status: 'PAUSED' })).toEqual({
      nextStatus: 'PENDING',
      consecutiveFailures: 0,
      consecutiveSuccesses: 0,
      changed: true,
    });
  });

  it('refuses to resume a monitor that is not paused', () => {
    expect(() => resume({ status: 'UP' })).toThrow(/Only a paused monitor/);
  });
});
