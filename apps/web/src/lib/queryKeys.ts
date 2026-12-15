import type { LatencyRange } from '@bayview/shared';

/**
 * Every TanStack Query key in the staff app, in one place, so live events can invalidate
 * the right ones. Keys are prefixes: invalidating `monitor(id)` also refreshes its stats,
 * latency and results.
 */
export const queryKeys = {
  dashboard: ['dashboard'] as const,
  services: ['services'] as const,
  monitor: (id: string) => ['monitor', id] as const,
  monitorStats: (id: string) => ['monitor', id, 'stats'] as const,
  monitorLatency: (id: string, range: LatencyRange) => ['monitor', id, 'latency', range] as const,
  monitorResults: (id: string) => ['monitor', id, 'results'] as const,
  /** Prefix for every incident list (open/resolved tabs and pages). */
  incidents: ['incidents'] as const,
  incident: (id: string) => ['incident', id] as const,
  notificationChannels: ['notifications', 'channels'] as const,
  notificationLog: ['notifications', 'log'] as const,
  /** Demo controls (demo mode only). */
  demoServices: ['demo', 'services'] as const,
  /** GET /api/public/config: demo mode flag and demo accounts. */
  appConfig: ['public', 'config'] as const,
  /** Public status page (polled every 30 s, no sign-in). */
  publicStatus: ['public', 'status'] as const,
  publicIncident: (id: string) => ['public', 'incident', id] as const,
};
