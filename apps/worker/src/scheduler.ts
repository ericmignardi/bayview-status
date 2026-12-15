import type { PrismaClient } from '@bayview/db';
import pLimit, { type LimitFunction } from 'p-limit';
import type { Logger } from 'pino';
import type { MonitorToCheck } from './runCheck.js';

/** The monitor fields the scheduler needs on top of what runCheck needs. */
export interface ScheduledMonitor extends MonitorToCheck {
  intervalSec: number;
  updatedAt: Date;
}

export interface SchedulerOptions {
  /** Returns every monitor that should be running (enabled and not paused). */
  load: () => Promise<ScheduledMonitor[]>;
  /** Runs and records one check. Errors are logged; they never stop the scheduler. */
  run: (monitor: ScheduledMonitor) => Promise<unknown>;
  concurrency: number;
  log: Logger;
  /** How often to re-read monitors from the database (US-08: changes picked up within 10 s). */
  reloadIntervalMs?: number;
  /** How often to look for due monitors. */
  tickMs?: number;
  random?: () => number;
  now?: () => number;
}

/** ±10% jitter (US-08), so monitors with the same interval drift apart instead of bunching. */
export const JITTER = 0.1;

interface Entry {
  monitor: ScheduledMonitor;
  nextDueAt: number;
}

/**
 * In-process scheduler (no queue): keeps a next-due time per monitor, and every tick starts
 * the due ones through a p-limit pool of `concurrency`. A monitor never has two checks in
 * flight. Every `reloadIntervalMs` it re-reads the monitor list and applies adds, edits
 * (by updatedAt) and removals.
 */
export class Scheduler {
  private readonly entries = new Map<string, Entry>();
  private readonly inFlight = new Map<string, Promise<void>>();
  private readonly limit: LimitFunction;
  private readonly random: () => number;
  private readonly now: () => number;
  private reloadTimer: NodeJS.Timeout | undefined;
  private tickTimer: NodeJS.Timeout | undefined;
  private stopped = false;

  constructor(private readonly options: SchedulerOptions) {
    this.limit = pLimit(options.concurrency);
    this.random = options.random ?? Math.random;
    this.now = options.now ?? Date.now;
  }

  /** Loads monitors, then starts the reload and tick timers. */
  async start(): Promise<void> {
    await this.reload();
    this.tick();
    this.reloadTimer = setInterval(
      () => void this.reload(),
      this.options.reloadIntervalMs ?? 10_000,
    );
    this.tickTimer = setInterval(() => this.tick(), this.options.tickMs ?? 1_000);
  }

  /** Stops scheduling, drops queued checks and waits up to `graceMs` for running ones. */
  async stop(graceMs = 15_000): Promise<void> {
    this.stopped = true;
    clearInterval(this.reloadTimer);
    clearInterval(this.tickTimer);
    this.limit.clearQueue();
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.allSettled([...this.inFlight.values()]),
      new Promise((resolve) => (timer = setTimeout(resolve, graceMs))),
    ]);
    clearTimeout(timer);
  }

  /** Monitor ids currently scheduled (for logs and tests). */
  get scheduledIds(): string[] {
    return [...this.entries.keys()];
  }

  /** Next interval for a monitor: intervalSec ±10%. */
  nextDelayMs(intervalSec: number): number {
    return Math.round(intervalSec * 1000 * (1 + (this.random() * 2 - 1) * JITTER));
  }

  async reload(): Promise<void> {
    let monitors: ScheduledMonitor[];
    try {
      monitors = await this.options.load();
    } catch (err) {
      // Keep the current schedule; the next reload will try again.
      this.options.log.error({ err }, 'could not load monitors');
      return;
    }
    if (this.stopped) return;

    const now = this.now();
    const seen = new Set<string>();
    for (const monitor of monitors) {
      seen.add(monitor.id);
      const entry = this.entries.get(monitor.id);
      if (!entry) {
        // New (or resumed): first check soon, spread over the first 10% of the interval.
        const firstDelay = Math.round(this.random() * monitor.intervalSec * 1000 * JITTER);
        this.entries.set(monitor.id, { monitor, nextDueAt: now + firstDelay });
        this.options.log.info(
          { monitorId: monitor.id, monitor: monitor.name },
          'monitor scheduled',
        );
      } else if (entry.monitor.updatedAt.getTime() !== monitor.updatedAt.getTime()) {
        // Edited: check again straight away with the new settings.
        this.entries.set(monitor.id, { monitor, nextDueAt: now });
        this.options.log.info({ monitorId: monitor.id, monitor: monitor.name }, 'monitor updated');
      }
    }
    for (const [id, entry] of this.entries) {
      if (!seen.has(id)) {
        this.entries.delete(id);
        this.options.log.info(
          { monitorId: id, monitor: entry.monitor.name },
          'monitor unscheduled',
        );
      }
    }
  }

  /** Starts every due monitor that isn't already running. */
  tick(): void {
    if (this.stopped) return;
    const now = this.now();
    for (const [id, entry] of this.entries) {
      if (entry.nextDueAt > now || this.inFlight.has(id)) continue;
      entry.nextDueAt = now + this.nextDelayMs(entry.monitor.intervalSec);
      const monitor = entry.monitor;
      const task = this.limit(() => this.options.run(monitor))
        .then(
          () => undefined,
          (err: unknown) =>
            this.options.log.error({ err, monitorId: id, monitor: monitor.name }, 'check failed'),
        )
        .finally(() => this.inFlight.delete(id));
      this.inFlight.set(id, task);
    }
  }
}

/** Enabled, non-paused monitors with the fields the scheduler and runCheck need. */
export function loadActiveMonitors(prisma: PrismaClient): Promise<ScheduledMonitor[]> {
  return prisma.monitor.findMany({
    where: { enabled: true, status: { not: 'PAUSED' } },
    select: {
      id: true,
      name: true,
      type: true,
      config: true,
      secretEnc: true,
      timeoutMs: true,
      intervalSec: true,
      updatedAt: true,
    },
  });
}
