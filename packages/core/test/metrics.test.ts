import { describe, expect, it } from 'vitest';
import { timeToAcknowledgeMs, timeToResolveMs } from '../src/incidents/metrics.js';

const startedAt = new Date('2026-12-15T14:00:00Z');

describe('MTTA / MTTR', () => {
  it('are null until acknowledged / resolved', () => {
    const i = { startedAt, acknowledgedAt: null, resolvedAt: null };
    expect(timeToAcknowledgeMs(i)).toBeNull();
    expect(timeToResolveMs(i)).toBeNull();
  });

  it('measure from the start', () => {
    const i = {
      startedAt,
      acknowledgedAt: new Date('2026-12-15T14:03:30Z'),
      resolvedAt: new Date('2026-12-15T14:45:00Z'),
    };
    expect(timeToAcknowledgeMs(i)).toBe(210_000);
    expect(timeToResolveMs(i)).toBe(45 * 60_000);
  });

  it('never go negative if clocks disagree', () => {
    const i = { startedAt, acknowledgedAt: new Date(startedAt.getTime() - 5), resolvedAt: null };
    expect(timeToAcknowledgeMs(i)).toBe(0);
  });
});
