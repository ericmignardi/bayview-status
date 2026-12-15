import {
  incidentListResponseSchema,
  incidentResponseSchema,
  type IncidentSummaryDto,
} from '@bayview/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, CircleCheck, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  ImpactBadge,
  IncidentStatusBadge,
  SourceChip,
  UnacknowledgedBadge,
} from '../components/Badges.js';
import { useNow } from '../hooks/useNow.js';
import { api } from '../lib/api.js';
import { formatDateTime, formatDuration, formatFull, formatTime } from '../lib/format.js';
import { errorMessage } from '../lib/form.js';
import { queryKeys } from '../lib/queryKeys.js';
import { PageHeader } from './AdminLayout.js';
import { NewIncidentDrawer } from './NewIncidentDrawer.js';

type Tab = 'open' | 'resolved';
const PAGE_SIZE = 25;

/** Acknowledge (US-11), shared by the list, the dashboard's pinned strip and the detail page. */
export function useAcknowledge() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.post(`/api/incidents/${id}/acknowledge`, {}, incidentResponseSchema),
    onSuccess: ({ incident }) => {
      queryClient.setQueryData(queryKeys.incident(incident.id), { incident });
      void queryClient.invalidateQueries({ queryKey: queryKeys.incidents });
      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
  });
}

/** How long it has been open, or how long it took (MTTR) once resolved. */
export function incidentDuration(i: IncidentSummaryDto, now: number): number {
  return i.mttrMs ?? now - Date.parse(i.startedAt);
}

/** Incidents list (design: Admin-Incidents): Open / Resolved tabs. Any staff member. */
export function Incidents() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('state') === 'resolved' ? 'resolved' : 'open';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const now = useNow(30_000);
  const acknowledge = useAcknowledge();

  const list = useQuery({
    queryKey: [...queryKeys.incidents, { tab, page }],
    queryFn: () =>
      api.get(
        `/api/incidents?state=${tab}&page=${page}&pageSize=${PAGE_SIZE}`,
        incidentListResponseSchema,
      ),
    placeholderData: (previous) => previous,
  });

  const go = (next: { state?: Tab; page?: number }) => {
    const p = new URLSearchParams();
    if ((next.state ?? tab) === 'resolved') p.set('state', 'resolved');
    if ((next.page ?? 1) > 1) p.set('page', String(next.page));
    setParams(p);
  };

  const data = list.data;
  const lastPage = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <>
      <PageHeader
        title="Incidents"
        actions={
          <button className="btn btn-p" type="button" onClick={() => setDrawerOpen(true)}>
            <Plus className="ic" aria-hidden="true" />
            New incident
          </button>
        }
      />
      <div className="content">
        <div className="tabs" role="tablist" aria-label="Incident status">
          {(['open', 'resolved'] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              aria-controls="incident-table"
              onClick={() => go({ state: t })}
            >
              {t === 'open' ? 'Open' : 'Resolved'}
              {data && <span className="n">{data.counts[t]}</span>}
            </button>
          ))}
        </div>

        {acknowledge.isError && (
          <div className="callout k-r" role="alert">
            <CircleAlert className="ic" aria-hidden="true" />
            {errorMessage(acknowledge.error)}
          </div>
        )}
        {list.isPending && <p className="muted">Loading incidents…</p>}
        {list.isError && (
          <div className="callout k-r" role="alert">
            <CircleAlert className="ic" aria-hidden="true" />
            {errorMessage(list.error)}
          </div>
        )}

        {data && data.incidents.length === 0 && (
          <div className="card empty" id="incident-table" role="tabpanel">
            <span className="eic" aria-hidden="true">
              <CircleCheck className="ic" />
            </span>
            {tab === 'open' ? (
              <>
                <h2 className="h2">No open incidents</h2>
                <p className="tx2">
                  Everything is quiet. New outages open an incident here automatically.
                </p>
              </>
            ) : (
              <>
                <h2 className="h2">No resolved incidents yet</h2>
                <p className="tx2">Resolved incidents and their root causes are kept here.</p>
              </>
            )}
          </div>
        )}

        {data && data.incidents.length > 0 && (
          <div className="card overflow-x-auto" id="incident-table" role="tabpanel">
            <table
              className="tbl min-w-[960px]"
              aria-label={tab === 'open' ? 'Open incidents' : 'Resolved incidents'}
            >
              <thead>
                <tr>
                  <th scope="col" className="w-[26%]">
                    Title
                  </th>
                  <th scope="col">Services</th>
                  <th scope="col">Impact</th>
                  <th scope="col">Status</th>
                  <th scope="col">Source</th>
                  <th scope="col">Started</th>
                  <th scope="col" className="text-right">
                    {tab === 'open' ? 'Duration' : 'MTTR'}
                  </th>
                  <th scope="col">Acknowledged by</th>
                </tr>
              </thead>
              <tbody>
                {data.incidents.map((i) => {
                  const unacked = !i.acknowledgedAt && i.status !== 'RESOLVED';
                  return (
                    <tr key={i.id} style={unacked ? { background: 'var(--r-bg)' } : undefined}>
                      <td className="whitespace-normal">
                        <Link
                          to={`/admin/incidents/${i.id}`}
                          className={`text-tx ${unacked ? 'font-bold' : 'font-semibold'}`}
                        >
                          {i.title}
                        </Link>
                        {unacked && (
                          <div className="mt-1">
                            <UnacknowledgedBadge />
                          </div>
                        )}
                      </td>
                      <td className="whitespace-normal">
                        {i.services.map((s) => s.name).join(', ')}
                      </td>
                      <td>
                        <ImpactBadge impact={i.impact} />
                      </td>
                      <td>
                        <IncidentStatusBadge status={i.status} />
                      </td>
                      <td>
                        <SourceChip source={i.source} />
                      </td>
                      <td className="mono tx2 text-xs">
                        <time dateTime={i.startedAt} title={formatFull(i.startedAt)}>
                          {formatDateTime(i.startedAt, new Date(now))}
                        </time>
                      </td>
                      <td className="mono num">{formatDuration(incidentDuration(i, now))}</td>
                      <td>
                        {i.acknowledgedBy && i.acknowledgedAt ? (
                          <>
                            {i.acknowledgedBy.name}{' '}
                            <span className="muted mono text-xs">
                              · {formatTime(i.acknowledgedAt)}
                            </span>
                          </>
                        ) : unacked ? (
                          <button
                            className="btn btn-sm btn-p"
                            type="button"
                            aria-label={`Acknowledge ${i.title}`}
                            disabled={acknowledge.isPending}
                            onClick={() => acknowledge.mutate(i.id)}
                          >
                            Acknowledge
                          </button>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {data && lastPage > 1 && (
          <nav className="flex items-center justify-end gap-2" aria-label="Pages">
            <span className="muted text-xs">
              Page {page} of {lastPage}
            </span>
            <button
              className="btn btn-sm"
              type="button"
              disabled={page <= 1}
              onClick={() => go({ page: page - 1 })}
            >
              Previous
            </button>
            <button
              className="btn btn-sm"
              type="button"
              disabled={page >= lastPage}
              onClick={() => go({ page: page + 1 })}
            >
              Next
            </button>
          </nav>
        )}
      </div>
      {drawerOpen && <NewIncidentDrawer onClose={() => setDrawerOpen(false)} />}
    </>
  );
}
