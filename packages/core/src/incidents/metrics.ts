// Incident response times (PRD §3 goal 4, US-11, US-14). Pure.
//   MTTA = acknowledgedAt − startedAt   (time to acknowledge)
//   MTTR = resolvedAt − startedAt       (time to resolve)
// Per incident these are durations; averaging them is the v2 reports page (PRD §6).

export interface IncidentTimes {
  startedAt: Date;
  acknowledgedAt: Date | null;
  resolvedAt: Date | null;
}

const elapsed = (from: Date, to: Date | null): number | null =>
  to === null ? null : Math.max(0, to.getTime() - from.getTime());

/** Milliseconds from start to acknowledgement; null until acknowledged. */
export const timeToAcknowledgeMs = (i: IncidentTimes): number | null =>
  elapsed(i.startedAt, i.acknowledgedAt);

/** Milliseconds from start to resolution; null until resolved. */
export const timeToResolveMs = (i: IncidentTimes): number | null =>
  elapsed(i.startedAt, i.resolvedAt);
