import {
  workerEventSchema,
  type DashboardResponse,
  type MonitorStatus,
  type WorkerEvent,
} from '@bayview/shared';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { queryKeys } from '../lib/queryKeys.js';
import { SESSION_KEY } from './useSession.js';

/** live = stream open; connecting = first connect or EventSource retrying; offline = gave up. */
export type LiveStatus = 'connecting' | 'live' | 'offline';

type Listener = (event: WorkerEvent) => void;

interface EventsContextValue {
  status: LiveStatus;
  /** When the last event arrived (for "Live · updated 2 s ago"). */
  lastEventAt: number | null;
  subscribe: (fn: Listener) => () => void;
}

const EventsContext = createContext<EventsContextValue | null>(null);

/** Invalidations are batched: at most one refetch of each key per window. */
const FLUSH_MS = 500;
/** After the server refuses the stream (e.g. signed out), try again this much later. */
const REOPEN_MS = 10_000;

const STATUS_WORD: Record<MonitorStatus, string> = {
  UP: 'up',
  DOWN: 'down',
  PENDING: 'pending',
  PAUSED: 'paused',
};

function keysFor(event: WorkerEvent): QueryKey[] {
  switch (event.type) {
    case 'check.result':
    case 'monitor.status':
      return [queryKeys.dashboard, queryKeys.monitor(event.monitorId), queryKeys.demoServices];
    case 'config.changed':
      return [
        queryKeys.dashboard,
        queryKeys.services,
        queryKeys.demoServices,
        ...(event.id && event.entity === 'monitor' ? [queryKeys.monitor(event.id)] : []),
      ];
    case 'incident.changed':
      return [
        queryKeys.dashboard,
        queryKeys.incidents,
        queryKeys.incident(event.incidentId),
        queryKeys.demoServices,
        // Alerts for the incident show up in the delivery log.
        queryKeys.notificationLog,
      ];
  }
}

/**
 * Opens one EventSource to GET /api/events for the signed-in staff app and turns events
 * into TanStack Query invalidations (PLAN Phase 3, `useEvents`). EventSource reconnects by
 * itself after network errors; after any reconnect (or a server `resync`) everything is
 * refetched, because events sent while disconnected were missed. Status changes are
 * announced politely to screen readers; focus never moves.
 */
export function EventsProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<LiveStatus>('connecting');
  const [lastEventAt, setLastEventAt] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const listeners = useRef(new Set<Listener>());
  const subscribe = useCallback((fn: Listener) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);

  useEffect(() => {
    let source: EventSource | null = null;
    let reopenTimer: ReturnType<typeof setTimeout> | undefined;
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    let hasOpened = false;
    const pending = new Map<string, QueryKey>();

    const flush = () => {
      flushTimer = undefined;
      for (const queryKey of pending.values()) void queryClient.invalidateQueries({ queryKey });
      pending.clear();
    };
    const invalidate = (keys: QueryKey[]) => {
      for (const key of keys) pending.set(JSON.stringify(key), key);
      flushTimer ??= setTimeout(flush, FLUSH_MS);
    };
    const refetchEverything = () => void queryClient.invalidateQueries();

    const monitorName = (id: string): string | undefined => {
      const data = queryClient.getQueryData<DashboardResponse>(queryKeys.dashboard);
      for (const group of data?.groups ?? [])
        for (const service of group.services)
          for (const m of service.monitors) if (m.id === id) return m.name;
      return undefined;
    };

    const onMessage = (raw: MessageEvent<string>) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.data);
      } catch {
        return;
      }
      const result = workerEventSchema.safeParse(parsed);
      if (!result.success) return;
      const event = result.data;
      setLastEventAt(Date.now());
      invalidate(keysFor(event));
      if (event.type === 'monitor.status') {
        const name = monitorName(event.monitorId) ?? 'A monitor';
        setAnnouncement(`${name} is now ${STATUS_WORD[event.to]}.`);
      }
      for (const fn of listeners.current) fn(event);
    };

    const open = () => {
      source = new EventSource('/api/events', { withCredentials: true });
      source.addEventListener('open', () => {
        setStatus('live');
        // A reconnect: anything sent while we were away was missed.
        if (hasOpened) refetchEverything();
        hasOpened = true;
      });
      source.addEventListener('error', () => {
        if (source?.readyState === EventSource.CLOSED) {
          // The server refused the stream (401 after sign-out or expiry, or the API is
          // down). Re-check the session: if it's gone, the layout sends us to sign-in.
          setStatus('offline');
          void queryClient.invalidateQueries({ queryKey: SESSION_KEY });
          reopenTimer = setTimeout(open, REOPEN_MS);
        } else {
          setStatus('connecting'); // EventSource is retrying by itself
        }
      });
      for (const type of [
        'check.result',
        'monitor.status',
        'config.changed',
        'incident.changed',
      ] satisfies WorkerEvent['type'][]) {
        source.addEventListener(type, onMessage as EventListener);
      }
      source.addEventListener('resync', refetchEverything);
    };

    open();
    return () => {
      clearTimeout(reopenTimer);
      clearTimeout(flushTimer);
      source?.close();
    };
  }, [queryClient]);

  const value = useMemo(
    () => ({ status, lastEventAt, subscribe }),
    [status, lastEventAt, subscribe],
  );

  return (
    <EventsContext.Provider value={value}>
      {children}
      <div className="sr" aria-live="polite" role="status">
        {announcement}
      </div>
    </EventsContext.Provider>
  );
}

function useEventsContext(): EventsContextValue {
  const ctx = useContext(EventsContext);
  if (!ctx) throw new Error('useEvents must be used inside <EventsProvider>');
  return ctx;
}

/** Connection state of the live stream, and when the last event arrived. */
export function useLiveStatus(): Pick<EventsContextValue, 'status' | 'lastEventAt'> {
  const { status, lastEventAt } = useEventsContext();
  return { status, lastEventAt };
}

/** Calls `handler` for every live event while the component is mounted. */
export function useLiveEvent(handler: Listener): void {
  const { subscribe } = useEventsContext();
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(() => subscribe((event) => latest.current(event)), [subscribe]);
}
