import {
  assertCanAcknowledge,
  IncidentRuleError,
  planManualIncident,
  planMonitorDown,
  planRecovery,
  planResolve,
  planUpdate,
  type PlannedUpdate,
  type UpdateRequest,
} from '@bayview/core';
import {
  EVENTS_CHANNEL,
  workerEventSchema,
  type IncidentImpact,
  type IncidentSource,
  type IncidentStatus,
  type MonitorStatus,
} from '@bayview/shared';
import type { Prisma } from '../generated/prisma/client.js';

// The database side of incidents (PRD US-09 to US-15), used by the worker (automatic
// incidents) and the API (people's actions). Each function runs inside a transaction the
// caller owns, so the caller can add its own writes (audit rows, monitor status) atomically.
// The rules themselves live in @bayview/core (incidentRules.ts); this file loads state,
// asks the rules, and writes what they decided.
//
// Locking, so "one open incident per service" holds with concurrent checks and people:
//   1. Service rows (FOR UPDATE) before reading or opening a service's incident.
//   2. Then the Incident row (FOR UPDATE) before changing it.
// Every path takes locks in that order, so they can't deadlock.

type Tx = Prisma.TransactionClient;

/** A Discord alert to send once the transaction has committed (see dispatch.ts). */
export interface AlertRequest {
  incidentId: string;
  event: 'OPENED' | 'UPDATED' | 'RESOLVED';
  /** The incident's status after this change (the embed's colour and status field). */
  status: IncidentStatus;
  /** The public update's text. */
  message: string;
}

export interface IncidentChange {
  incidentId: string;
  /** What happened, for logs: opened, attached, recovered, refailed, … */
  action: string;
  alerts: AlertRequest[];
}

/** No incident with that id. */
export class IncidentNotFoundError extends Error {
  constructor() {
    super('Incident not found');
    this.name = 'IncidentNotFoundError';
  }
}

// ---------------------------------------------------------------- worker

export interface MonitorStatusChange {
  monitorId: string;
  monitorName: string;
  serviceId: string;
  from: MonitorStatus;
  to: MonitorStatus;
  /** The latest check's message (shown in the internal update when it goes DOWN). */
  message: string;
  at: Date;
}

/**
 * Applies the incident rules after a monitor's status changed. Call it in the same
 * transaction that wrote the monitor's new status, so the service's monitors are read
 * with the change included. Only DOWN and UP transitions matter.
 */
export async function applyMonitorStatusChange(
  tx: Tx,
  change: MonitorStatusChange,
): Promise<IncidentChange[]> {
  if (change.to !== 'DOWN' && change.to !== 'UP') return [];

  const service = await lockService(tx, change.serviceId);
  if (!service) return [];
  const monitorStatuses = await serviceMonitorStatuses(tx, change.serviceId);

  if (change.to === 'DOWN') {
    const open = await openIncidentForService(tx, change.serviceId);
    const plan = planMonitorDown({
      service,
      monitor: { name: change.monitorName, message: change.message },
      monitorStatuses,
      openIncident: open,
    });
    if (plan.kind === 'none') return [];

    if (plan.kind === 'open') {
      const incident = await tx.incident.create({
        data: {
          title: plan.title,
          status: plan.status,
          impact: plan.impact,
          source: 'AUTO',
          startedAt: change.at,
          services: { create: { serviceId: change.serviceId } },
        },
      });
      await addUpdates(tx, incident.id, plan.updates, null, change.at);
      await notifyIncidentChanged(tx, incident.id);
      return [
        {
          incidentId: incident.id,
          action: 'opened',
          alerts: alertsFor(incident.id, 'OPENED', plan.updates),
        },
      ];
    }

    // attach
    const locked = await lockIncident(tx, plan.incidentId);
    if (!locked || locked.status === 'RESOLVED') return [];
    if (plan.newStatus) {
      await tx.incident.update({
        where: { id: plan.incidentId },
        data: { status: plan.newStatus },
      });
    }
    await addUpdates(tx, plan.incidentId, plan.updates, null, change.at);
    await notifyIncidentChanged(tx, plan.incidentId);
    return [
      {
        incidentId: plan.incidentId,
        action: plan.newStatus ? 'refailed' : 'attached',
        alerts: alertsFor(plan.incidentId, 'UPDATED', plan.updates),
      },
    ];
  }

  // UP: recover the service's open AUTO incidents whose services are all OPERATIONAL.
  // (AUTO incidents have exactly one service, the one locked above.)
  const candidates = await tx.incident.findMany({
    where: {
      source: 'AUTO',
      status: { in: ['INVESTIGATING', 'IDENTIFIED'] },
      services: { some: { serviceId: change.serviceId } },
    },
    select: {
      id: true,
      status: true,
      source: true,
      services: {
        select: {
          service: {
            select: {
              id: true,
              name: true,
              monitors: { where: { enabled: true }, select: { status: true } },
            },
          },
        },
      },
    },
  });

  const changes: IncidentChange[] = [];
  for (const candidate of candidates) {
    const plan = planRecovery({
      id: candidate.id,
      status: candidate.status,
      source: candidate.source,
      services: candidate.services.map(({ service: s }) => ({
        id: s.id,
        name: s.name,
        monitorStatuses:
          s.id === change.serviceId ? monitorStatuses : s.monitors.map((m) => m.status),
      })),
    });
    if (!plan) continue;
    const locked = await lockIncident(tx, plan.incidentId);
    if (!locked || (locked.status !== 'INVESTIGATING' && locked.status !== 'IDENTIFIED')) continue;
    await tx.incident.update({ where: { id: plan.incidentId }, data: { status: plan.newStatus } });
    await addUpdates(tx, plan.incidentId, plan.updates, null, change.at);
    await notifyIncidentChanged(tx, plan.incidentId);
    changes.push({
      incidentId: plan.incidentId,
      action: 'recovered',
      alerts: alertsFor(plan.incidentId, 'UPDATED', plan.updates),
    });
  }
  return changes;
}

// ---------------------------------------------------------------- people (API)

export interface CreateManualIncidentInput {
  serviceIds: readonly string[];
  title: string;
  impact: IncidentImpact;
  message: string;
  userId: string;
  at: Date;
}

/**
 * Opens a MANUAL incident (US-15). Refuses services that already have an open incident,
 * to keep one open incident per service (the worker relies on it). Doesn't touch monitors.
 */
export async function createManualIncident(
  tx: Tx,
  input: CreateManualIncidentInput,
): Promise<IncidentChange> {
  const ids = [...new Set(input.serviceIds)].sort(); // sorted: a stable lock order
  const services: { id: string; name: string }[] = [];
  for (const id of ids) {
    const service = await lockService(tx, id);
    if (!service) throw new IncidentRuleError('BAD_REQUEST', 'Choose services that exist');
    services.push(service);
  }
  for (const service of services) {
    const open = await openIncidentForService(tx, service.id);
    if (open) {
      throw new IncidentRuleError(
        'CONFLICT',
        `${service.name} already has an open incident. Post an update there instead.`,
      );
    }
  }

  const plan = planManualIncident({ message: input.message });
  const incident = await tx.incident.create({
    data: {
      title: input.title,
      status: plan.status,
      impact: input.impact,
      source: plan.source,
      startedAt: input.at,
      createdById: input.userId,
      services: { create: ids.map((serviceId) => ({ serviceId })) },
    },
  });
  await addUpdates(tx, incident.id, [plan.update], input.userId, input.at);
  await notifyIncidentChanged(tx, incident.id);
  return {
    incidentId: incident.id,
    action: 'opened',
    alerts: alertsFor(incident.id, 'OPENED', [plan.update]),
  };
}

/** Acknowledge (US-11): records who and when, once. */
export async function acknowledgeIncident(
  tx: Tx,
  input: { incidentId: string; userId: string; at: Date },
): Promise<IncidentChange> {
  const incident = await lockIncident(tx, input.incidentId);
  if (!incident) throw new IncidentNotFoundError();
  assertCanAcknowledge(incident);
  await tx.incident.update({
    where: { id: input.incidentId },
    data: { acknowledgedAt: input.at, acknowledgedById: input.userId },
  });
  await notifyIncidentChanged(tx, input.incidentId);
  return { incidentId: input.incidentId, action: 'acknowledged', alerts: [] };
}

/** Post an update and optionally change the status (US-12); notes on resolved ones (US-14). */
export async function postIncidentUpdate(
  tx: Tx,
  input: { incidentId: string; userId: string; request: UpdateRequest; at: Date },
): Promise<IncidentChange & { statusChanged: boolean; newStatus: IncidentStatus }> {
  const incident = await lockIncident(tx, input.incidentId);
  if (!incident) throw new IncidentNotFoundError();
  const plan = planUpdate(incident, input.request);
  if (plan.statusChanged) {
    await tx.incident.update({ where: { id: input.incidentId }, data: { status: plan.newStatus } });
  }
  await addUpdates(tx, input.incidentId, [plan.update], input.userId, input.at);
  await notifyIncidentChanged(tx, input.incidentId);
  return {
    incidentId: input.incidentId,
    action: 'updated',
    alerts: alertsFor(input.incidentId, 'UPDATED', [plan.update]),
    statusChanged: plan.statusChanged,
    newStatus: plan.newStatus,
  };
}

/** Resolve with a root cause (US-14). */
export async function resolveIncident(
  tx: Tx,
  input: {
    incidentId: string;
    userId: string;
    rootCause: string;
    publicMessage?: string | undefined;
    at: Date;
  },
): Promise<IncidentChange> {
  const incident = await lockIncident(tx, input.incidentId);
  if (!incident) throw new IncidentNotFoundError();
  const plan = planResolve(incident, {
    rootCause: input.rootCause,
    publicMessage: input.publicMessage,
  });
  await tx.incident.update({
    where: { id: input.incidentId },
    data: { status: 'RESOLVED', resolvedAt: input.at, rootCause: plan.rootCause },
  });
  await addUpdates(tx, input.incidentId, [plan.update], input.userId, input.at);
  await notifyIncidentChanged(tx, input.incidentId);
  return {
    incidentId: input.incidentId,
    action: 'resolved',
    alerts: alertsFor(input.incidentId, 'RESOLVED', [plan.update]),
  };
}

// ---------------------------------------------------------------- helpers

async function lockService(
  tx: Tx,
  serviceId: string,
): Promise<{ id: string; name: string } | null> {
  const [row] = await tx.$queryRaw<{ id: string; name: string }[]>`
    SELECT id::text AS id, name FROM "Service" WHERE id = ${serviceId}::uuid FOR UPDATE`;
  return row ?? null;
}

async function lockIncident(
  tx: Tx,
  incidentId: string,
): Promise<{ id: string; status: IncidentStatus; acknowledgedAt: Date | null } | null> {
  const [row] = await tx.$queryRaw<
    { id: string; status: IncidentStatus; acknowledgedAt: Date | null }[]
  >`
    SELECT id::text AS id, status::text AS status, "acknowledgedAt"
    FROM "Incident" WHERE id = ${incidentId}::uuid FOR UPDATE`;
  return row ?? null;
}

/** Disabled monitors aren't checked, so (like on the dashboard) they don't count. */
async function serviceMonitorStatuses(tx: Tx, serviceId: string): Promise<MonitorStatus[]> {
  const monitors = await tx.monitor.findMany({
    where: { serviceId, enabled: true },
    select: { status: true },
  });
  return monitors.map((m) => m.status);
}

async function openIncidentForService(
  tx: Tx,
  serviceId: string,
): Promise<{ id: string; status: IncidentStatus; source: IncidentSource } | null> {
  return tx.incident.findFirst({
    where: { status: { not: 'RESOLVED' }, services: { some: { serviceId } } },
    orderBy: { startedAt: 'desc' },
    select: { id: true, status: true, source: true },
  });
}

async function addUpdates(
  tx: Tx,
  incidentId: string,
  updates: readonly PlannedUpdate[],
  authorId: string | null,
  at: Date,
): Promise<void> {
  // One millisecond apart, so the timeline keeps their order (internal, then public).
  for (const [i, u] of updates.entries()) {
    await tx.incidentUpdate.create({
      data: {
        incidentId,
        status: u.status,
        message: u.message,
        isPublic: u.isPublic,
        authorId,
        createdAt: new Date(at.getTime() + i),
      },
    });
  }
}

/** Only public updates are sent to Discord; internal notes never leave the app. */
function alertsFor(
  incidentId: string,
  event: AlertRequest['event'],
  updates: readonly PlannedUpdate[],
): AlertRequest[] {
  return updates
    .filter((u) => u.isPublic)
    .map((u) => ({ incidentId, event, status: u.status, message: u.message }));
}

/** NOTIFY inside the transaction: delivered to the API's listener only on commit. */
async function notifyIncidentChanged(tx: Tx, incidentId: string): Promise<void> {
  const payload = JSON.stringify(workerEventSchema.parse({ type: 'incident.changed', incidentId }));
  await tx.$executeRaw`SELECT pg_notify(${EVENTS_CHANNEL}, ${payload})`;
}
