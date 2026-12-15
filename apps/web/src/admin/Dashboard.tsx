import {
  dashboardResponseSchema,
  type CheckerState,
  type DashboardMonitor,
  type DashboardResponse,
  type DashboardService,
} from '@bayview/shared';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  CircleAlert,
  CircleCheck,
  CirclePause,
  CircleX,
  Eye,
  EyeOff,
  Plus,
  TriangleAlert,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Sparkline } from '../components/Sparkline.js';
import { MonitorStatusBadge, ServiceStatusBadge, TypeChip } from '../components/StatusBadge.js';
import { PinnedIncidents } from '../components/PinnedIncidents.js';
import { useLiveEvent, useLiveStatus } from '../hooks/useEvents.js';
import { useNow } from '../hooks/useNow.js';
import { api } from '../lib/api.js';
import { errorMessage } from '../lib/form.js';
import { formatAgo, formatLatency, formatTime, formatUptime } from '../lib/format.js';
import { queryKeys } from '../lib/queryKeys.js';
import { PageHeader, useCurrentUser } from './AdminLayout.js';

/** The heartbeat itself sends no event, so the dashboard also polls for "Checker offline". */
const POLL_MS = 30_000;
/** How long a row stays tinted after a new result (design: "Live update"). */
const FLASH_MS = 1800;

export function useDashboard() {
  return useQuery({
    queryKey: queryKeys.dashboard,
    queryFn: () => api.get('/api/dashboard', dashboardResponseSchema),
    refetchInterval: POLL_MS,
  });
}

/** US-05: every monitor's current state, live (design: Admin-Dashboard). */
export function Dashboard() {
  const user = useCurrentUser();
  const dashboard = useDashboard();
  const now = useNow();
  const flashing = useFlashingRows();
  const isAdmin = user.role === 'ADMIN';

  const data = dashboard.data;
  const monitors = data ? allMonitors(data) : [];
  const services = data?.groups.flatMap((g) =>
    g.services.filter((s) => s.monitors.length > 0).map((s) => ({ group: g.name, service: s })),
  );

  return (
    <>
      {data?.checker.offline && <CheckerOfflineBanner checker={data.checker} now={now} />}
      <PageHeader
        title="Dashboard"
        actions={
          <>
            <LiveIndicator now={now} />
            {isAdmin && (
              <Link className="btn btn-p" to="/admin/monitors/new">
                <Plus className="ic" aria-hidden="true" />
                Add monitor
              </Link>
            )}
          </>
        }
      />
      <div className="content">
        {dashboard.isPending && <DashboardSkeleton />}
        {dashboard.isError && (
          <div className="callout k-r" role="alert">
            <CircleAlert className="ic" aria-hidden="true" />
            {errorMessage(dashboard.error)}
          </div>
        )}

        {data && <PinnedIncidents incidents={data.pinnedIncidents} now={now} />}

        {data && monitors.length === 0 && <EmptyState isAdmin={isAdmin} />}

        {data && monitors.length > 0 && (
          <>
            <Summary monitors={monitors} checker={data.checker} now={now} />
            {services?.map(({ group, service }) => (
              <ServiceCard
                key={service.id}
                group={group}
                service={service}
                now={now}
                stale={data.checker.offline}
                flashing={flashing}
              />
            ))}
          </>
        )}
      </div>
    </>
  );
}

function allMonitors(data: DashboardResponse): DashboardMonitor[] {
  return data.groups.flatMap((g) => g.services.flatMap((s) => s.monitors));
}

/** Monitor ids that just got a result, for FLASH_MS each. */
function useFlashingRows(): ReadonlySet<string> {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useLiveEvent((event) => {
    if (event.type !== 'check.result') return;
    const id = event.monitorId;
    clearTimeout(timers.current.get(id));
    setIds((prev) => new Set(prev).add(id));
    timers.current.set(
      id,
      setTimeout(() => {
        timers.current.delete(id);
        setIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }, FLASH_MS),
    );
  });
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((t) => clearTimeout(t));
  }, []);
  return ids;
}

function LiveIndicator({ now }: { now: number }) {
  const { status, lastEventAt } = useLiveStatus();
  const [color, text] =
    status === 'live'
      ? [
          'var(--g-bar)',
          lastEventAt
            ? `Live · updated ${formatAgo(new Date(lastEventAt).toISOString(), now)}`
            : 'Live',
        ]
      : status === 'connecting'
        ? ['var(--a-bar)', 'Connecting…']
        : ['var(--nd)', 'Live updates off · refreshing every 30 s'];
  return (
    <span className="tx2 inline-flex items-center gap-1.5 text-xs">
      <span className="dot" style={{ background: color }} aria-hidden="true" />
      {text}
    </span>
  );
}

function CheckerOfflineBanner({ checker, now }: { checker: CheckerState; now: number }) {
  return (
    <div className="bnr bnr-warn" role="alert">
      <TriangleAlert className="ic" aria-hidden="true" />
      <strong>Checker offline</strong>
      <span className="tx2">
        {checker.heartbeatAt
          ? `Last heartbeat ${formatAgo(checker.heartbeatAt, now)} (${formatTime(checker.heartbeatAt)}). `
          : 'No heartbeat from the checker yet. '}
        Statuses below may be out of date. Check that the worker is running.
      </span>
    </div>
  );
}

function StatCard({
  kind,
  icon,
  value,
  label,
}: {
  kind: string;
  icon: ReactNode;
  value: ReactNode;
  label: string;
}) {
  return (
    <div className="card stat flex-row items-center gap-3">
      <span className={`bdg ${kind}`} style={{ padding: 6 }}>
        {icon}
      </span>
      <span className="flex flex-col">
        {value}
        <span className="muted text-xs">{label}</span>
      </span>
    </div>
  );
}

function Summary({
  monitors,
  checker,
  now,
}: {
  monitors: DashboardMonitor[];
  checker: CheckerState;
  now: number;
}) {
  const count = (status: string) => monitors.filter((m) => m.status === status).length;
  const icon = (Icon: typeof CircleCheck) => <Icon className="ic" aria-hidden="true" />;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard
        kind="k-g"
        icon={icon(CircleCheck)}
        value={<span className="v">{count('UP')}</span>}
        label="Up"
      />
      <StatCard
        kind="k-r"
        icon={icon(CircleX)}
        value={<span className="v">{count('DOWN')}</span>}
        label="Down"
      />
      <StatCard
        kind="k-n"
        icon={icon(CirclePause)}
        value={<span className="v">{count('PAUSED')}</span>}
        label="Paused"
      />
      <StatCard
        kind={checker.offline ? 'k-a' : 'k-g'}
        icon={icon(checker.offline ? TriangleAlert : Activity)}
        value={
          <span className="font-semibold">
            {checker.offline ? 'Checker offline' : 'Checker online'}
          </span>
        }
        label={
          checker.heartbeatAt
            ? `Heartbeat ${formatAgo(checker.heartbeatAt, now)}`
            : 'No heartbeat yet'
        }
      />
    </div>
  );
}

function ServiceCard({
  group,
  service,
  now,
  stale,
  flashing,
}: {
  group: string;
  service: DashboardService;
  now: number;
  stale: boolean;
  flashing: ReadonlySet<string>;
}) {
  const headingId = `svc-${service.id}`;
  const n = service.monitors.length;
  return (
    <section className="card overflow-hidden" aria-labelledby={headingId}>
      <div className="flex flex-wrap items-center gap-2.5 border-b border-bd px-3.5 py-2.5">
        <h2 className="h2" id={headingId}>
          {service.name}
        </h2>
        <ServiceStatusBadge status={service.status} />
        <span className="muted text-xs">
          {group} · {n} monitor{n === 1 ? '' : 's'}
        </span>
        <span className="muted ml-auto inline-flex items-center gap-1 text-xs">
          {service.isPublic ? (
            <Eye className="ic" aria-hidden="true" />
          ) : (
            <EyeOff className="ic" aria-hidden="true" />
          )}
          {service.isPublic ? 'Public' : 'Hidden from status page'}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="tbl" aria-label={`${service.name} monitors`} style={{ minWidth: 900 }}>
          <thead>
            <tr>
              <th scope="col" style={{ width: '11%' }}>
                Status
              </th>
              <th scope="col" style={{ width: '23%' }}>
                Monitor
              </th>
              <th scope="col" style={{ width: '7%' }}>
                Type
              </th>
              <th scope="col" style={{ width: '22%' }}>
                Target
              </th>
              <th scope="col" style={{ width: '9%' }}>
                Last check
              </th>
              <th scope="col" className="num" style={{ width: '8%' }}>
                Latency
              </th>
              <th scope="col" className="num" style={{ width: '9%' }}>
                24 h uptime
              </th>
              <th scope="col" style={{ width: '11%' }}>
                Last 24 h
              </th>
            </tr>
          </thead>
          <tbody>
            {service.monitors.map((m) => (
              <tr key={m.id} className={flashing.has(m.id) ? 'live' : undefined}>
                <td>
                  <MonitorStatusBadge status={m.status} />
                </td>
                <td style={{ whiteSpace: 'normal' }}>
                  <Link
                    to={`/admin/monitors/${m.id}`}
                    style={{ color: 'var(--tx)', fontWeight: 600, textDecoration: 'none' }}
                  >
                    {m.name}
                  </Link>
                  {!m.enabled && <span className="chip ml-2">Disabled</span>}
                </td>
                <td>
                  <TypeChip type={m.type} />
                </td>
                <td
                  className="mono muted"
                  style={{
                    fontSize: 12,
                    maxWidth: 260,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                  title={m.target}
                >
                  {m.target}
                </td>
                <td
                  className="mono"
                  style={{ fontSize: 12, color: stale ? 'var(--a)' : 'var(--tx2)' }}
                >
                  {formatAgo(m.lastCheckedAt, now)}
                </td>
                <td className="mono num">{formatLatency(m.lastLatencyMs)}</td>
                <td className="mono num">{formatUptime(m.uptime24h)}</td>
                <td>
                  <Sparkline points={m.sparkline} span="last 24 hours" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function EmptyState({ isAdmin }: { isAdmin: boolean }) {
  return (
    <div className="card empty">
      <span className="eic">
        <Activity className="ic" aria-hidden="true" />
      </span>
      <h2 className="h2">No monitors yet</h2>
      <p className="tx2 max-w-md">
        {isAdmin
          ? 'Add a check for a lab service, like DNS on DC01 or the osTicket web page, and it will be watched automatically.'
          : 'Only IT admins can add monitors. Once they do, every check shows up here live.'}
      </p>
      {isAdmin && (
        <Link className="btn btn-p" to="/admin/monitors/new">
          <Plus className="ic" aria-hidden="true" />
          Add monitor
        </Link>
      )}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="card flex flex-col gap-3 p-4" role="status" aria-label="Loading monitors…">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="skel" style={{ height: 18, width: `${90 - i * 12}%` }} />
      ))}
    </div>
  );
}
