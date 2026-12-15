import type {
  IncidentImpact,
  IncidentSource,
  IncidentStatus,
  IncidentUpdateStatus,
  MonitorStatus,
} from '@bayview/shared';
import { serviceStatus } from '../status/serviceStatus.js';

// Incident rules (PRD US-09, US-11 to US-15). Pure: each function looks at the current state
// and returns what should happen (a plan); the database layer (packages/db) carries it out
// inside one transaction. No I/O, no clock.
//
//   monitor → DOWN, service has no open incident        → open AUTO incident (INVESTIGATING)
//   monitor → DOWN, service has an open incident        → internal update on that incident
//              ...and that AUTO incident is MONITORING  → back to INVESTIGATING (+ public update)
//   monitor → UP, every service of an open AUTO
//              incident is OPERATIONAL again            → MONITORING (+ public update)
//
// Recovery and re-failure only move AUTO incidents: a MANUAL incident ("printers not
// printing") is about something the checks can't see, so only people change its status.

export interface ServiceRef {
  id: string;
  name: string;
}

/** A system-written update (authorId null). */
export interface PlannedUpdate {
  status: IncidentStatus;
  message: string;
  isPublic: boolean;
}

export interface OpenIncidentRef {
  id: string;
  status: IncidentStatus;
  source: IncidentSource;
}

/** Error from a rule; `code` maps to the API's error codes (409 / 400). */
export class IncidentRuleError extends Error {
  constructor(
    readonly code: 'CONFLICT' | 'BAD_REQUEST',
    message: string,
  ) {
    super(message);
    this.name = 'IncidentRuleError';
  }
}

export const isOpenStatus = (status: IncidentStatus): boolean => status !== 'RESOLVED';

// ---------------------------------------------------------------- automatic (worker)

export interface MonitorDownInput {
  service: ServiceRef;
  /** The monitor that just changed to DOWN, and its latest error message. */
  monitor: { name: string; message: string };
  /** Status of every monitor in the service, after the change. */
  monitorStatuses: readonly MonitorStatus[];
  /** The service's open incident, if any (there is at most one: one per service). */
  openIncident: OpenIncidentRef | null;
}

export type MonitorDownPlan =
  | { kind: 'none' }
  | {
      kind: 'open';
      title: string;
      impact: IncidentImpact;
      status: 'INVESTIGATING';
      updates: PlannedUpdate[];
    }
  | {
      kind: 'attach';
      incidentId: string;
      /** Set when the incident's status changes (re-failure while MONITORING). */
      newStatus: IncidentStatus | null;
      updates: PlannedUpdate[];
    };

/** A monitor changed to DOWN (US-09, US-13 re-failure). */
export function planMonitorDown(input: MonitorDownInput): MonitorDownPlan {
  if (serviceStatus(input.monitorStatuses) !== 'OUTAGE') return { kind: 'none' };
  const internal = (status: IncidentStatus): PlannedUpdate => ({
    status,
    isPublic: false,
    message: `Automated: ${input.monitor.name} failing: ${input.monitor.message || 'no message'}`,
  });

  const open = input.openIncident;
  if (!open) {
    return {
      kind: 'open',
      title: `${input.service.name} outage`,
      impact: impactOf(input.monitorStatuses),
      status: 'INVESTIGATING',
      updates: [
        internal('INVESTIGATING'),
        {
          status: 'INVESTIGATING',
          isPublic: true,
          message: `We're aware of a problem with ${input.service.name} and are investigating.`,
        },
      ],
    };
  }

  if (open.source === 'AUTO' && open.status === 'MONITORING') {
    return {
      kind: 'attach',
      incidentId: open.id,
      newStatus: 'INVESTIGATING',
      updates: [
        internal('INVESTIGATING'),
        {
          status: 'INVESTIGATING',
          isPublic: true,
          message: `${input.service.name} is having problems again. We're investigating.`,
        },
      ],
    };
  }

  return { kind: 'attach', incidentId: open.id, newStatus: null, updates: [internal(open.status)] };
}

/** MAJOR when every active monitor in the service is DOWN, MINOR otherwise (US-09). */
export function impactOf(monitorStatuses: readonly MonitorStatus[]): IncidentImpact {
  const active = monitorStatuses.filter((s) => s !== 'PAUSED');
  return active.length > 0 && active.every((s) => s === 'DOWN') ? 'MAJOR' : 'MINOR';
}

export interface RecoveryCandidate extends OpenIncidentRef {
  /** Every service of the incident, each with the status of all its monitors. */
  services: readonly (ServiceRef & { monitorStatuses: readonly MonitorStatus[] })[];
}

export interface RecoveryPlan {
  incidentId: string;
  newStatus: 'MONITORING';
  updates: PlannedUpdate[];
}

/**
 * A monitor changed to UP (US-13). Returns the incident to move to MONITORING, or null.
 * Only open AUTO incidents that aren't already MONITORING, and only when every one of the
 * incident's services is fully OPERATIONAL.
 */
export function planRecovery(incident: RecoveryCandidate): RecoveryPlan | null {
  if (incident.source !== 'AUTO') return null;
  if (incident.status !== 'INVESTIGATING' && incident.status !== 'IDENTIFIED') return null;
  if (incident.services.length === 0) return null;
  const allUp = incident.services.every((s) => serviceStatus(s.monitorStatuses) === 'OPERATIONAL');
  if (!allUp) return null;
  const names = incident.services.map((s) => s.name);
  const subject = joinNames(names);
  const verb = names.length === 1 ? 'has' : 'have';
  return {
    incidentId: incident.id,
    newStatus: 'MONITORING',
    updates: [
      {
        status: 'MONITORING',
        isPublic: true,
        message: `${subject} ${verb} recovered. We're monitoring to make sure it stays stable.`,
      },
    ],
  };
}

/** "A", "A and B", "A, B and C". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;
}

// ---------------------------------------------------------------- people (API)

/** Opening an incident by hand (US-15): MANUAL, INVESTIGATING, first update public. */
export function planManualIncident(input: { message: string }): {
  status: 'INVESTIGATING';
  source: 'MANUAL';
  update: PlannedUpdate;
} {
  return {
    status: 'INVESTIGATING',
    source: 'MANUAL',
    update: { status: 'INVESTIGATING', isPublic: true, message: input.message },
  };
}

/** Acknowledge (US-11): once, and only while the incident is open. */
export function assertCanAcknowledge(incident: {
  status: IncidentStatus;
  acknowledgedAt: Date | null;
}): void {
  if (!isOpenStatus(incident.status)) {
    throw new IncidentRuleError('CONFLICT', 'This incident is already resolved');
  }
  if (incident.acknowledgedAt) {
    throw new IncidentRuleError('CONFLICT', 'This incident is already acknowledged');
  }
}

export interface UpdateRequest {
  message: string;
  status?: IncidentUpdateStatus | undefined;
  isPublic: boolean;
}

/**
 * Posting an update (US-12). The update carries the incident's new status (or its current
 * one when none is chosen). Resolved incidents only take internal notes (US-14).
 */
export function planUpdate(
  incident: { status: IncidentStatus },
  request: UpdateRequest,
): { newStatus: IncidentStatus; statusChanged: boolean; update: PlannedUpdate } {
  if (!isOpenStatus(incident.status)) {
    if (request.isPublic) {
      throw new IncidentRuleError('BAD_REQUEST', 'A resolved incident only takes internal notes');
    }
    if (request.status) {
      throw new IncidentRuleError('BAD_REQUEST', "A resolved incident's status can't change");
    }
  }
  const newStatus = request.status ?? incident.status;
  return {
    newStatus,
    statusChanged: newStatus !== incident.status,
    update: { status: newStatus, isPublic: request.isPublic, message: request.message },
  };
}

/** The public update added when resolving without a closing message. */
export const DEFAULT_RESOLVED_MESSAGE = 'This incident has been resolved.';

/**
 * Resolving (US-14): needs a root cause of at least 20 characters (also checked by the
 * shared schema). Always adds one public RESOLVED update, so the status page and Discord
 * show that it's over; the root cause itself stays internal.
 */
export function planResolve(
  incident: { status: IncidentStatus },
  request: { rootCause: string; publicMessage?: string | undefined },
  rootCauseMin = 20,
): { rootCause: string; update: PlannedUpdate } {
  if (!isOpenStatus(incident.status)) {
    throw new IncidentRuleError('CONFLICT', 'This incident is already resolved');
  }
  const rootCause = request.rootCause.trim();
  if (rootCause.length < rootCauseMin) {
    throw new IncidentRuleError(
      'BAD_REQUEST',
      `The root cause needs at least ${rootCauseMin} characters`,
    );
  }
  const closing = request.publicMessage?.trim();
  return {
    rootCause,
    update: {
      status: 'RESOLVED',
      isPublic: true,
      message: closing ? closing : DEFAULT_RESOLVED_MESSAGE,
    },
  };
}
