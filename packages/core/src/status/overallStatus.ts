import type { IncidentImpact, IncidentStatus, OverallStatus, ServiceStatus } from '@bayview/shared';

/**
 * The status page banner (US-16), from the public services' statuses and the open
 * incidents that affect them:
 *
 * - MAJOR_OUTAGE   an open incident with MAJOR impact, or every service that has data is down
 * - PARTIAL_OUTAGE any service is down, or any other open incident
 * - NO_DATA        no service has data yet (first run: "Status coming soon")
 * - OPERATIONAL    otherwise
 *
 * Incidents in MONITORING don't count: their services have recovered and the system is
 * only watching, so the banner shouldn't say something is still broken.
 */
export function overallStatus(
  services: readonly ServiceStatus[],
  openIncidents: readonly { status: IncidentStatus; impact: IncidentImpact }[],
): OverallStatus {
  const ongoing = openIncidents.filter((i) => i.status !== 'MONITORING' && i.status !== 'RESOLVED');
  const withData = services.filter((s) => s !== 'UNKNOWN');
  const down = withData.filter((s) => s === 'OUTAGE');

  if (ongoing.some((i) => i.impact === 'MAJOR')) return 'MAJOR_OUTAGE';
  if (down.length > 0 && down.length === withData.length) return 'MAJOR_OUTAGE';
  if (down.length > 0 || ongoing.length > 0) return 'PARTIAL_OUTAGE';
  if (withData.length === 0) return 'NO_DATA';
  return 'OPERATIONAL';
}
