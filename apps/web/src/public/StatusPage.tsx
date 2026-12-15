import {
  PUBLIC_REFRESH_MS,
  UPTIME_BAR_DAYS_PHONE,
  publicStatusResponseSchema,
  type OverallStatus,
  type PublicGroup,
  type PublicIncidentSummary,
  type PublicStatusResponse,
} from '@bayview/shared';
import { useQuery } from '@tanstack/react-query';
import {
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Clock,
  RefreshCw,
  TriangleAlert,
  WifiOff,
  type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router';
import { INCIDENT_STATUS, IncidentStatusBadge } from '../components/Badges.js';
import { ServiceStatusBadge } from '../components/StatusBadge.js';
import { UptimeBar } from '../components/UptimeBar.js';
import { useMediaQuery } from '../hooks/useMediaQuery.js';
import { useNow } from '../hooks/useNow.js';
import { api } from '../lib/api.js';
import { formatAgo, formatTime, formatWeekdayDay, torontoDay } from '../lib/format.js';
import { queryKeys } from '../lib/queryKeys.js';
import { PublicLayout } from './PublicLayout.js';

// The public status page (US-16): what Bayview staff check before calling IT. Everything
// on it comes from GET /api/public/status, which only carries public fields. Polls every
// 30 s, so a new incident or a public update shows up within 30 s (US-12).

/** Same breakpoint as the design's phone layout (the CSS uses a matching container query). */
const PHONE_QUERY = '(max-width: 600px)';

export function usePublicStatus() {
  return useQuery({
    queryKey: queryKeys.publicStatus,
    queryFn: () => api.get('/api/public/status', publicStatusResponseSchema),
    refetchInterval: PUBLIC_REFRESH_MS,
    // A status page left open on a shared screen should stay current.
    refetchIntervalInBackground: true,
  });
}

interface BannerLook {
  kind: string;
  Icon: LucideIcon;
  title: string;
  text: string;
}

const BANNER: Record<OverallStatus, BannerLook> = {
  OPERATIONAL: {
    kind: 'k-g',
    Icon: CircleCheck,
    title: 'All systems operational',
    text: 'Everything is working normally.',
  },
  PARTIAL_OUTAGE: {
    kind: 'k-a',
    Icon: TriangleAlert,
    title: 'Partial outage',
    text: "Some systems aren't working right now. IT is on it.",
  },
  MAJOR_OUTAGE: {
    kind: 'k-r',
    Icon: CircleAlert,
    title: 'Major outage',
    text: 'Important systems are down. IT is working on it now.',
  },
  NO_DATA: {
    kind: 'k-n',
    Icon: Clock,
    title: 'Status coming soon',
    text: "We've just started checking Bayview's systems. Results will appear here within a few minutes.",
  },
};

function Banner({ overall }: { overall: OverallStatus }) {
  const { kind, Icon, title, text } = BANNER[overall];
  return (
    // Announced politely when it changes on a refresh; never moves focus.
    <section className={`banner ${kind}`} role="status" aria-live="polite">
      <Icon className="ic" aria-hidden="true" />
      <div>
        <h1>{title}</h1>
        <p>{text}</p>
      </div>
    </section>
  );
}

/** "2:11 PM" today, otherwise "Mon, Dec 14 · 2:11 PM". */
function startedText(iso: string, now: number): string {
  const day = torontoDay(iso);
  return day === torontoDay(now)
    ? formatTime(iso)
    : `${formatWeekdayDay(day)} · ${formatTime(iso)}`;
}

function ActiveIncident({ incident, now }: { incident: PublicIncidentSummary; now: number }) {
  const href = `/incidents/${incident.id}`;
  const update = incident.latestUpdate;
  return (
    <article className="card inc">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Link className="t" to={href}>
          {incident.title}
        </Link>
        <IncidentStatusBadge status={incident.status} large />
      </div>
      <p className="tx2 text-[13px]">
        Affects <strong className="text-tx">{incident.services.join(', ')}</strong> · Started{' '}
        {startedText(incident.startedAt, now)} ET
      </p>
      {update && (
        <div className="upd">
          <p>
            <strong>{INCIDENT_STATUS[update.status].label}</strong> — {update.message}
          </p>
          <p className="muted mt-1.5 text-xs">
            <time dateTime={update.createdAt}>
              {formatTime(update.createdAt)} · {formatAgo(update.createdAt, now)}
            </time>
          </p>
        </div>
      )}
      <Link
        to={href}
        className="inline-flex min-h-11 items-center gap-1 self-start text-sm font-semibold"
      >
        See all updates <ChevronRight className="ic" aria-hidden="true" />
      </Link>
    </article>
  );
}

function Groups({ groups, phone }: { groups: PublicGroup[]; phone: boolean }) {
  return (
    <div className="flex flex-col gap-3.5">
      {groups.map((g) => (
        <div key={g.name} className="card">
          <h3 className="grph">{g.name}</h3>
          {g.services.map((s) => (
            <div key={s.name} className="svc">
              <div className="svcrow">
                <div>
                  <h4 className="svcname">{s.name}</h4>
                  {s.description && <p className="svcdesc">{s.description}</p>}
                </div>
                <ServiceStatusBadge status={s.status} />
              </div>
              <UptimeBar
                name={s.name}
                days={phone ? s.days.slice(-UPTIME_BAR_DAYS_PHONE) : s.days}
                uptime={phone ? s.uptime30d : s.uptime90d}
              />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function HistoryEntry({ incident }: { incident: PublicIncidentSummary }) {
  const resolved = incident.status === 'RESOLVED' && incident.resolvedAt;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <Link to={`/incidents/${incident.id}`} className="font-semibold">
          {incident.title}
        </Link>
        <IncidentStatusBadge status={incident.status} />
      </div>
      {resolved ? (
        <>
          {incident.latestUpdate && <p className="tx2 text-sm">{incident.latestUpdate.message}</p>}
          <p className="muted text-xs">
            {incident.services.join(', ')} · {formatTime(incident.startedAt)} –{' '}
            {formatTime(incident.resolvedAt ?? incident.startedAt)} ET
          </p>
        </>
      ) : (
        <p className="muted text-[13px]">Ongoing · started {formatTime(incident.startedAt)}</p>
      )}
    </div>
  );
}

function History({ data }: { data: PublicStatusResponse }) {
  const byDay = new Map<string, PublicIncidentSummary[]>();
  for (const i of data.recentIncidents) {
    const day = torontoDay(i.startedAt);
    byDay.set(day, [...(byDay.get(day) ?? []), i]);
  }
  const today = data.historyDays[0];
  return (
    <div className="card px-5 py-1">
      {data.historyDays.map((day) => {
        const incidents = byDay.get(day) ?? [];
        return (
          <div key={day} className="day">
            <h3 className="dayh">{day === today ? 'Today' : formatWeekdayDay(day)}</h3>
            {incidents.length === 0 ? (
              <p className="muted text-sm">No incidents reported.</p>
            ) : (
              <div className="flex flex-col gap-4">
                {incidents.map((i) => (
                  <HistoryEntry key={i.id} incident={i} />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Shown when the API can't be reached (design: Status-Unavailable.dc.html). */
export function Unavailable({
  lastSuccessAt,
  retryAt,
  onRetry,
  retrying,
}: {
  lastSuccessAt: number | null;
  retryAt: number;
  onRetry: () => void;
  retrying: boolean;
}) {
  const now = useNow(1000);
  const seconds = Math.max(0, Math.ceil((retryAt - now) / 1000));
  return (
    <section className="banner k-n" role="alert">
      <WifiOff className="ic" aria-hidden="true" />
      <div className="flex flex-col gap-3">
        <div>
          <h1>Status temporarily unavailable</h1>
          <p>
            We can&apos;t load the latest status right now. This page will try again automatically
            every 30 seconds. If something isn&apos;t working, contact the IT help desk.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[13px]">
          <button type="button" className="btn" onClick={onRetry} disabled={retrying}>
            <RefreshCw className="ic" aria-hidden="true" />
            {retrying ? 'Trying…' : 'Try again now'}
          </button>
          {lastSuccessAt !== null && (
            <span className="tx2">
              Last successful update: {formatTime(new Date(lastSuccessAt).toISOString())} ET
            </span>
          )}
          {!retrying && <span className="muted">Retrying in {seconds} s</span>}
        </div>
      </div>
    </section>
  );
}

export function StatusPage() {
  const query = usePublicStatus();
  const phone = useMediaQuery(PHONE_QUERY);
  const now = useNow(15_000);
  const { data } = query;

  if (query.isError) {
    return (
      <PublicLayout title="Bayview Status — unavailable">
        <Unavailable
          lastSuccessAt={data ? query.dataUpdatedAt : null}
          retryAt={query.errorUpdatedAt + PUBLIC_REFRESH_MS}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      </PublicLayout>
    );
  }

  if (!data) {
    return (
      <PublicLayout title="Bayview Status">
        <p role="status" className="muted">
          Loading status…
        </p>
      </PublicLayout>
    );
  }

  const footer =
    data.overall === 'NO_DATA'
      ? 'Waiting for first results · refreshes automatically'
      : `Last updated ${formatTime(data.generatedAt)} · refreshes automatically`;

  return (
    <PublicLayout title="Bayview Status" footer={footer}>
      <Banner overall={data.overall} />

      {data.activeIncidents.length > 0 && (
        <section aria-labelledby="active-incidents">
          <h2 className="ph2" id="active-incidents">
            Active incidents
          </h2>
          <div className="flex flex-col gap-3">
            {data.activeIncidents.map((i) => (
              <ActiveIncident key={i.id} incident={i} now={now} />
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="systems">
        <h2 className="ph2" id="systems">
          Systems
        </h2>
        {data.groups.length === 0 ? (
          <p className="card muted p-5 text-sm">No systems are listed yet.</p>
        ) : (
          <Groups groups={data.groups} phone={phone} />
        )}
      </section>

      {data.overall !== 'NO_DATA' && (
        <section aria-labelledby="past-incidents">
          <h2 className="ph2" id="past-incidents">
            Past incidents · last {data.historyDays.length} days
          </h2>
          <History data={data} />
        </section>
      )}
    </PublicLayout>
  );
}
