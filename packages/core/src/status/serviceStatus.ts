import type { MonitorStatus, ServiceStatus } from '@bayview/shared';

/**
 * Worst-of rule (PRD §4): a service's status comes from its active monitors.
 * - any monitor DOWN                 → OUTAGE
 * - every active monitor UP          → OPERATIONAL
 * - otherwise (PENDING, or no active
 *   monitors at all)                 → UNKNOWN
 * PAUSED monitors are left out entirely.
 */
export function serviceStatus(monitorStatuses: readonly MonitorStatus[]): ServiceStatus {
  const active = monitorStatuses.filter((s) => s !== 'PAUSED');
  if (active.includes('DOWN')) return 'OUTAGE';
  if (active.length > 0 && active.every((s) => s === 'UP')) return 'OPERATIONAL';
  return 'UNKNOWN';
}
