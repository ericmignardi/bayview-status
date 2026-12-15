import { demoServicesResponseSchema, type DemoService } from '@bayview/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CirclePlay, FlaskConical, Power, Zap } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { ServiceStatusBadge } from '../components/StatusBadge.js';
import { useNow } from '../hooks/useNow.js';
import { api } from '../lib/api.js';
import { formatDuration } from '../lib/format.js';
import { errorMessage } from '../lib/form.js';
import { queryKeys } from '../lib/queryKeys.js';
import { PageHeader } from './AdminLayout.js';

/** US-21: simulate and end outages (design: Admin-Demo-Controls). Admin, demo mode only. */
export function DemoControls() {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const services = useQuery({
    queryKey: queryKeys.demoServices,
    queryFn: () => api.get('/api/demo/services', demoServicesResponseSchema),
  });

  const toggle = useMutation({
    mutationFn: ({ id, start }: { id: string; start: boolean }) =>
      start
        ? api.postNoContent(`/api/demo/services/${id}/outage`)
        : api.del(`/api/demo/services/${id}/outage`),
    onMutate: () => setError(null),
    onError: (err) => setError(errorMessage(err)),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.demoServices });
      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
  });

  return (
    <>
      <PageHeader
        title="Demo controls"
        actions={
          <span className="bdg k-ac">
            <FlaskConical className="ic" aria-hidden="true" />
            Demo mode only
          </span>
        }
      />
      <div className="content">
        <section className="card flex max-w-[900px] items-start gap-4 px-5 py-[18px]">
          <span className="bdg k-ac p-2">
            <CirclePlay className="ic" aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-1.5">
            <h2 className="h2">Watch the whole workflow in about 3 minutes</h2>
            <p className="tx2 text-[13px]">
              “Simulate outage” forces that service&apos;s simulated monitors to fail. After 2
              failed checks (about 40 s) the service shows Outage, an incident opens, and Discord is
              alerted. Acknowledge it, post an update, then “End outage”: it recovers, moves to
              Monitoring, and you resolve it with a root cause.
            </p>
            <p className="muted text-xs">
              Real checks (the app&apos;s own Postgres over TCP and web UI over HTTP) aren&apos;t
              affected.
            </p>
          </div>
        </section>

        {error && (
          <div className="callout k-r max-w-[900px]" role="alert">
            {error}
          </div>
        )}

        <div className="card max-w-[900px] overflow-x-auto">
          {services.isPending && (
            <p className="muted p-4" role="status">
              Loading…
            </p>
          )}
          {services.isError && (
            <p className="callout k-r m-3" role="alert">
              Couldn&apos;t load the services. {errorMessage(services.error)}
            </p>
          )}
          {services.data && (
            <table className="tbl" aria-label="Demo services">
              <thead>
                <tr>
                  <th scope="col" className="w-[40%]">
                    Service
                  </th>
                  <th scope="col" className="w-[18%]">
                    Current state
                  </th>
                  <th scope="col" className="w-[18%]">
                    Monitors
                  </th>
                  <th scope="col" className="w-[24%]">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody>
                {services.data.services.map((s) => (
                  <ServiceRow
                    key={s.id}
                    service={s}
                    busy={toggle.isPending && toggle.variables.id === s.id}
                    onToggle={(start) => toggle.mutate({ id: s.id, start })}
                  />
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </>
  );
}

function monitorsLabel(s: DemoService): string {
  const parts = [];
  if (s.simulatedMonitors > 0) parts.push(`${s.simulatedMonitors} simulated`);
  if (s.realMonitors > 0) {
    parts.push(`${s.realMonitors} real check${s.realMonitors === 1 ? '' : 's'}`);
  }
  return parts.length ? parts.join(', ') : 'No monitors';
}

function ServiceRow({
  service: s,
  busy,
  onToggle,
}: {
  service: DemoService;
  busy: boolean;
  onToggle: (start: boolean) => void;
}) {
  const now = useNow(15_000);
  return (
    <tr>
      <td className="whitespace-normal">
        <strong>{s.name}</strong>
        {s.outageActive && (
          <div className="mono mt-0.5 text-[11.5px] text-r">
            Outage simulated
            {s.outageStartedAt && ` · ${formatDuration(now - Date.parse(s.outageStartedAt))}`}
            {s.openIncident ? (
              <>
                {' · '}
                <Link to={`/admin/incidents/${s.openIncident.id}`}>incident open</Link>
              </>
            ) : (
              ' · waiting for 2 failed checks'
            )}
          </div>
        )}
      </td>
      <td>
        <ServiceStatusBadge status={s.status} />
      </td>
      <td className="tx2">{monitorsLabel(s)}</td>
      <td>
        {s.simulatedMonitors === 0 ? (
          <span className="muted text-xs">Real checks · can&apos;t simulate</span>
        ) : s.outageActive ? (
          <button
            className="btn btn-sm"
            type="button"
            disabled={busy}
            onClick={() => onToggle(false)}
          >
            <Power className="ic" aria-hidden="true" />
            End outage
          </button>
        ) : (
          <button
            className="btn btn-sm btn-d"
            type="button"
            disabled={busy}
            onClick={() => onToggle(true)}
          >
            <Zap className="ic" aria-hidden="true" />
            Simulate outage
          </button>
        )}
      </td>
    </tr>
  );
}
