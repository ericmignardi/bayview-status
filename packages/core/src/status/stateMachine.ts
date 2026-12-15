import type { MonitorStatus } from '@bayview/shared';

// The per-monitor status state machine from PRD §4. Pure: no I/O, no clock.
//
//   PENDING --(success x recoveryThreshold)--> UP
//   PENDING --(failure x failureThreshold)---> DOWN
//   UP      --(failure x failureThreshold)---> DOWN
//   DOWN    --(success x recoveryThreshold)--> UP
//   any     --(paused by user)---------------> PAUSED
//   PAUSED  --(resumed by user)--------------> PENDING
//
// Counting is "consecutive": a success resets the failure count and vice versa.

/** The monitor fields the state machine reads (a subset of the Monitor row). */
export interface MonitorState {
  status: MonitorStatus;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  failureThreshold: number;
  recoveryThreshold: number;
}

export interface Transition {
  nextStatus: MonitorStatus;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  /** True when nextStatus differs from the current status (write a StatusEvent). */
  changed: boolean;
}

/** Applies one check result to a monitor. */
export function applyResult(monitor: MonitorState, result: { ok: boolean }): Transition {
  if (monitor.status === 'PAUSED') {
    // A result that raced with a pause is ignored: paused monitors don't change.
    return {
      nextStatus: 'PAUSED',
      consecutiveFailures: monitor.consecutiveFailures,
      consecutiveSuccesses: monitor.consecutiveSuccesses,
      changed: false,
    };
  }

  const consecutiveSuccesses = result.ok ? monitor.consecutiveSuccesses + 1 : 0;
  const consecutiveFailures = result.ok ? 0 : monitor.consecutiveFailures + 1;

  let nextStatus = monitor.status;
  if (result.ok && monitor.status !== 'UP' && consecutiveSuccesses >= monitor.recoveryThreshold) {
    nextStatus = 'UP';
  } else if (
    !result.ok &&
    monitor.status !== 'DOWN' &&
    consecutiveFailures >= monitor.failureThreshold
  ) {
    nextStatus = 'DOWN';
  }

  return {
    nextStatus,
    consecutiveFailures,
    consecutiveSuccesses,
    changed: nextStatus !== monitor.status,
  };
}

/** Pausing (US-07): no checks run and counters start again on resume. */
export function pause(monitor: Pick<MonitorState, 'status'>): Transition {
  return {
    nextStatus: 'PAUSED',
    consecutiveFailures: 0,
    consecutiveSuccesses: 0,
    changed: monitor.status !== 'PAUSED',
  };
}

/** Resuming goes back to PENDING: the monitor has to prove its state again. */
export function resume(monitor: Pick<MonitorState, 'status'>): Transition {
  if (monitor.status !== 'PAUSED') {
    throw new Error(`Only a paused monitor can be resumed (status is ${monitor.status})`);
  }
  return { nextStatus: 'PENDING', consecutiveFailures: 0, consecutiveSuccesses: 0, changed: true };
}
