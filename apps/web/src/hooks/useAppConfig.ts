import { appConfigResponseSchema } from '@bayview/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { queryKeys } from '../lib/queryKeys.js';

/**
 * Whether the server runs in demo mode (and, if so, the demo accounts). It can't change
 * while the server runs, so it's fetched once.
 */
export function useAppConfig() {
  return useQuery({
    queryKey: queryKeys.appConfig,
    queryFn: () => api.get('/api/public/config', appConfigResponseSchema),
    staleTime: Infinity,
  });
}

/** True only once the server has said it's in demo mode. */
export function useDemoMode(): boolean {
  return useAppConfig().data?.demoMode === true;
}
