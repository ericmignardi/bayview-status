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
};
