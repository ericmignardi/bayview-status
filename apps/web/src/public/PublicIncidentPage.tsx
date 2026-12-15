import {
  PUBLIC_REFRESH_MS,
  publicIncidentResponseSchema,
  type IncidentImpact,
  type PublicIncidentDetail,
} from '@bayview/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { IncidentStatusBadge } from '../components/Badges.js';
import { useNow } from '../hooks/useNow.js';
import { api, isApiError } from '../lib/api.js';
import {
  formatDuration,
  formatShortDay,
  formatTime,
  formatUpdateTime,
  formatWeekdayDay,
  torontoDay,
} from '../lib/format.js';
import { queryKeys } from '../lib/queryKeys.js';
import { PublicLayout } from './PublicLayout.js';
import { Unavailable } from './StatusPage.js';

// The public incident page (US-17): title, affected services, impact, status and the
// public updates, newest first. Polls like the status page while the incident is open.

/** Plain words for staff, as in the design (not "MINOR"/"MAJOR"). */
const IMPACT_TEXT: Record<IncidentImpact, string> = {
  MINOR: 'Partial outage',
  MAJOR: 'Major outage',
};

/** "Started today at 2:11 PM ET · ongoing for 30 min" or "Dec 11 · 10:58 AM – 11:45 AM ET · lasted 47 min". */
function whenText(incident: PublicIncidentDetail, now: number): string {
  const start = incident.startedAt;
  const startDay = torontoDay(start);
  if (!incident.resolvedAt) {
    const on = startDay === torontoDay(now) ? 'today' : formatWeekdayDay(startDay);
    return `Started ${on} at ${formatTime(start)} ET · ongoing for ${formatDuration(now - Date.parse(start))}`;
  }
  const end = incident.resolvedAt;
  const endDay = torontoDay(end);
  const to =
    endDay === startDay ? formatTime(end) : `${formatShortDay(endDay)} · ${formatTime(end)}`;
  const lasted = formatDuration(Date.parse(end) - Date.parse(start));
  return `${formatShortDay(startDay)} · ${formatTime(start)} – ${to} ET · lasted ${lasted}`;
}

function BackLink() {
  return (
    <Link
      to="/"
      className="-my-3 inline-flex min-h-11 items-center gap-1 self-start text-sm font-semibold"
    >
      <ChevronLeft className="ic" aria-hidden="true" />
      All systems
    </Link>
  );
}

function Timeline({ incident }: { incident: PublicIncidentDetail }) {
  const now = new Date();
  return (
    <ol className="m-0 list-none p-0">
      {incident.updates.map((u, i) => {
        const last = i === incident.updates.length - 1;
        return (
          <li key={`${u.createdAt}-${i}`} className="grid grid-cols-[20px_minmax(0,1fr)] gap-3.5">
            <span className="flex flex-col items-center" aria-hidden="true">
              <span
                className="dot mt-1.5 size-3"
                style={{ background: i === 0 ? 'var(--ac)' : 'var(--bd2)' }}
              />
              {!last && <span className="mt-1.5 w-0.5 flex-1 bg-bd" />}
            </span>
            <div className={`flex flex-col gap-1.5 ${last ? '' : 'pb-5'}`}>
              <div className="flex flex-wrap items-center gap-2.5">
                <IncidentStatusBadge status={u.status} />
                <time className="muted text-[13px]" dateTime={u.createdAt}>
                  {formatUpdateTime(u.createdAt, now)}
                </time>
              </div>
              <p className="whitespace-pre-line text-[15px]">{u.message}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function PublicIncidentPage() {
  const { id = '' } = useParams();
  const now = useNow(30_000);
  const query = useQuery({
    queryKey: queryKeys.publicIncident(id),
    queryFn: () =>
      api.get(`/api/public/incidents/${encodeURIComponent(id)}`, publicIncidentResponseSchema),
    // Keep polling while it's open; a resolved incident no longer changes.
    refetchInterval: (q) =>
      q.state.data?.incident.status === 'RESOLVED' ? false : PUBLIC_REFRESH_MS,
    refetchIntervalInBackground: true,
  });

  if (query.isError && isApiError(query.error, 404)) {
    return (
      <PublicLayout title="Incident not found — Bayview Status">
        <BackLink />
        <section className="card flex flex-col gap-2 p-6">
          <h1 className="text-2xl font-bold">Incident not found</h1>
          <p className="tx2">
            This incident doesn&apos;t exist, or it isn&apos;t shown on the status page.
          </p>
        </section>
      </PublicLayout>
    );
  }

  if (query.isError) {
    return (
      <PublicLayout title="Bayview Status — unavailable">
        <BackLink />
        <Unavailable
          lastSuccessAt={query.data ? query.dataUpdatedAt : null}
          retryAt={query.errorUpdatedAt + PUBLIC_REFRESH_MS}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </PublicLayout>
    );
  }

  const { data } = query;
  if (!data) {
    return (
      <PublicLayout title="Bayview Status">
        <BackLink />
        <p role="status" className="muted">
          Loading incident…
        </p>
      </PublicLayout>
    );
  }

  const { incident } = data;
  const resolved = incident.status === 'RESOLVED';
  return (
    <PublicLayout
      title={`${incident.title} — Bayview Status`}
      footer={
        resolved
          ? 'Resolved incidents stay listed for 14 days'
          : `Last updated ${formatTime(data.generatedAt)} · refreshes automatically`
      }
    >
      <BackLink />
      <section className="card flex flex-col gap-3.5 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[28px] font-bold tracking-[-0.015em]">{incident.title}</h1>
          {/* Announced when the status changes on a refresh. */}
          <span role="status" aria-live="polite">
            <IncidentStatusBadge status={incident.status} large />
          </span>
        </div>
        <dl className="kv text-sm">
          <dt>Affects</dt>
          <dd>
            <strong>{incident.services.join(', ')}</strong>
          </dd>
          <dt>Impact</dt>
          <dd>{IMPACT_TEXT[incident.impact]}</dd>
          <dt>When</dt>
          <dd>{whenText(incident, now)}</dd>
        </dl>
      </section>
      <section aria-labelledby="updates">
        <h2 className="ph2" id="updates">
          Updates · newest first
        </h2>
        <div className="card p-6">
          {incident.updates.length === 0 ? (
            <p className="muted text-sm">No updates yet.</p>
          ) : (
            <Timeline incident={incident} />
          )}
        </div>
      </section>
    </PublicLayout>
  );
}
