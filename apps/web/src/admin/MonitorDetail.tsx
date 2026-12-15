import {
  checkResultListResponseSchema,
  describeTarget,
  latencySeriesResponseSchema,
  monitorResponseSchema,
  monitorStatsResponseSchema,
  type CheckResultDto,
  type LatencyRange,
  type LatencySeriesResponse,
  type MonitorDto,
  type MonitorStatsResponse,
} from '@bayview/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, CirclePause, CircleX, Pause, Pencil, Play, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { CertBadge } from '../components/CertBadge.js';
import { LatencyChart } from '../components/LatencyChart.js';
import { MonitorStatusBadge, TypeChip } from '../components/StatusBadge.js';
import { useNow } from '../hooks/useNow.js';
import { api } from '../lib/api.js';
import { errorMessage } from '../lib/form.js';
import {
  formatAgo,
  formatDateTime,
  formatLatency,
  formatLogTime,
  formatUptime,
} from '../lib/format.js';
import { queryKeys } from '../lib/queryKeys.js';
import { PageHeader, useCurrentUser } from './AdminLayout.js';
import { DeleteMonitorDialog } from './DeleteMonitorDialog.js';
import { useMonitor } from './MonitorForm.js';
import { useServices } from './Services.js';

const FIRST_ROWS = 10;

/** US-06 history for one monitor, plus US-07 pause/resume/delete (design: Admin-Monitor-Detail). */
export function MonitorDetail() {
  const { id = '' } = useParams();
  const user = useCurrentUser();
  const isAdmin = user.role === 'ADMIN';
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const now = useNow();
  const [range, setRange] = useState<LatencyRange>('24h');
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const monitor = useMonitor(id);
  const services = useServices();
  const stats = useQuery({
    queryKey: queryKeys.monitorStats(id),
    queryFn: () => api.get(`/api/monitors/${id}/stats`, monitorStatsResponseSchema),
  });
  const latency = useQuery({
    queryKey: queryKeys.monitorLatency(id, range),
    queryFn: () =>
      api.get(`/api/monitors/${id}/latency?range=${range}`, latencySeriesResponseSchema),
    placeholderData: (previous) => previous,
  });
  const results = useQuery({
    queryKey: queryKeys.monitorResults(id),
    queryFn: () =>
      api.get(`/api/monitors/${id}/results`, checkResultListResponseSchema).then((r) => r.results),
  });

  const toggle = useMutation({
    mutationFn: (action: 'pause' | 'resume') =>
      api.post(`/api/monitors/${id}/${action}`, {}, monitorResponseSchema),
    onSuccess: ({ monitor: m }) => {
      setActionError(null);
      queryClient.setQueryData(queryKeys.monitor(id), m);
      void queryClient.invalidateQueries({ queryKey: queryKeys.monitor(id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
    onError: (err) => setActionError(errorMessage(err)),
  });

  if (monitor.isPending) {
    return (
      <>
        <PageHeader title="Monitor" />
        <div className="content">
          <p className="muted">Loading…</p>
        </div>
      </>
    );
  }
  if (monitor.isError) {
    return (
      <>
        <PageHeader title="Monitor" />
        <div className="content">
          <div className="callout k-r" role="alert">
            <CircleAlert className="ic" aria-hidden="true" />
            {errorMessage(monitor.error)}
          </div>
          <Link to="/admin">Back to the dashboard</Link>
        </div>
      </>
    );
  }

  const m = monitor.data;
  const serviceName = services.data
    ?.flatMap((g) => g.services)
    .find((s) => s.id === m.serviceId)?.name;
  const paused = m.status === 'PAUSED';

  return (
    <>
      <PageHeader title="Monitor" />
      <div className="content">
        <p className="crumb">
          <Link to="/admin">Dashboard</Link>›<span>{serviceName ?? 'Service'}</span>
        </p>

        <section className="card flex flex-wrap items-start gap-4 p-5" aria-labelledby="mon-name">
          <MonitorStatusBadge status={m.status} large />
          <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-1">
            <h2 className="h2 flex items-center gap-2 text-base" id="mon-name">
              {m.name} <TypeChip type={m.type} />
              {!m.enabled && <span className="chip">Disabled</span>}
            </h2>
            <p className="mono muted break-all text-xs">{describeTarget(m.type, m.config)}</p>
            <p className="tx2 text-xs">
              {serviceName ?? 'Service'} · every {m.intervalSec} s · timeout {m.timeoutSec} s · down
              after {m.failureThreshold} fails · up after {m.recoveryThreshold} passes ·{' '}
              {paused
                ? 'paused · no checks running'
                : `last check ${formatAgo(m.lastCheckedAt, now)}`}
            </p>
          </div>
          {isAdmin && (
            <div className="flex gap-2">
              <button
                className="btn"
                type="button"
                disabled={toggle.isPending}
                onClick={() => toggle.mutate(paused ? 'resume' : 'pause')}
              >
                {paused ? (
                  <Play className="ic" aria-hidden="true" />
                ) : (
                  <Pause className="ic" aria-hidden="true" />
                )}
                {paused ? 'Resume' : 'Pause'}
              </button>
              <Link className="btn" to={`/admin/monitors/${m.id}/edit`}>
                <Pencil className="ic" aria-hidden="true" />
                Edit
              </Link>
              <button className="btn btn-d" type="button" onClick={() => setDeleting(true)}>
                <Trash2 className="ic" aria-hidden="true" />
                Delete
              </button>
            </div>
          )}
        </section>

        <div aria-live="polite">
          {actionError && (
            <div className="callout k-r" role="alert">
              {actionError}
            </div>
          )}
        </div>
        <StateCallout monitor={m} results={results.data} />

        <StatCards stats={stats.data} />

        <section className="card flex flex-col gap-3 p-5" aria-labelledby="sec-latency">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="h2" id="sec-latency">
              Response time
            </h2>
            <span className="muted text-xs">Dashed lines mark status changes</span>
            <div className="seg-ctl ml-auto" role="group" aria-label="Time range">
              {(['24h', '7d'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={range === r}
                  onClick={() => setRange(r)}
                >
                  {r === '24h' ? '24 h' : '7 d'}
                </button>
              ))}
            </div>
          </div>
          {latency.isError && <p className="err">{errorMessage(latency.error)}</p>}
          {latency.data && (
            <>
              <LatencyChart series={latency.data} />
              <LatencyTable series={latency.data} />
            </>
          )}
        </section>

        <ResultsCard results={results.data} isError={results.isError} />
      </div>

      {deleting && (
        <DeleteMonitorDialog
          monitor={m}
          serviceName={serviceName}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            queryClient.removeQueries({ queryKey: queryKeys.monitor(id) });
            void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
            void queryClient.invalidateQueries({ queryKey: queryKeys.services });
            void navigate('/admin', { replace: true });
          }}
        />
      )}
    </>
  );
}

/** Down: the error is the first thing you read. Paused: why nothing is happening. */
function StateCallout({
  monitor,
  results,
}: {
  monitor: MonitorDto;
  results: CheckResultDto[] | undefined;
}) {
  if (monitor.status === 'DOWN') {
    const failedInARow = results ? results.findIndex((r) => r.ok) : -1;
    const count = failedInARow === -1 ? results?.length : failedInARow;
    const latestFailure = results?.find((r) => !r.ok);
    return (
      <div className="callout k-r" role="status">
        <CircleX className="ic" aria-hidden="true" />
        <div className="flex flex-col gap-1">
          <strong>
            Failing
            {monitor.lastStatusChangeAt && ` since ${formatDateTime(monitor.lastStatusChangeAt)}`}
            {count ? ` · ${count} failed check${count === 1 ? '' : 's'} in a row` : ''}
          </strong>
          {latestFailure && <p className="mono text-xs">{latestFailure.message}</p>}
        </div>
      </div>
    );
  }
  if (monitor.status === 'PAUSED') {
    return (
      <div className="callout k-n" role="status">
        <CirclePause className="ic" aria-hidden="true" />
        <span>
          Paused
          {monitor.lastStatusChangeAt && ` since ${formatDateTime(monitor.lastStatusChangeAt)}`}. No
          checks run, and this monitor doesn&apos;t count toward uptime or service status until
          it&apos;s resumed.
        </span>
      </div>
    );
  }
  if (monitor.status === 'PENDING' && results?.length === 0) {
    return (
      <div className="card empty">
        <h3 className="h2">Waiting for the first check</h3>
        <p className="tx2">
          Results usually appear within {monitor.intervalSec} seconds. The certificate card appears
          after the first check that sees one.
        </p>
      </div>
    );
  }
  return null;
}

function StatCards({ stats }: { stats: MonitorStatsResponse | undefined }) {
  const card = (label: string, value: number | null | undefined) => (
    <div className="card stat">
      <span className="muted text-xs">{label}</span>
      <span className="v">{stats ? formatUptime(value) : '…'}</span>
      {stats && value === null && <span className="muted text-xs">No checks yet</span>}
    </div>
  );
  const cert = stats?.cert;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {card('Uptime · 24 h', stats?.uptime.h24)}
      {card('Uptime · 7 d', stats?.uptime.d7)}
      {card('Uptime · 30 d', stats?.uptime.d30)}
      <div className="card stat">
        <span className="muted text-xs">TLS certificate</span>
        {cert ? (
          <>
            <span>
              <CertBadge level={cert.level} daysRemaining={cert.daysRemaining} />
            </span>
            <span className="muted break-words text-xs">
              {formatDateTime(cert.validTo)}
              {cert.subject && ` · CN=${cert.subject}`}
              {cert.issuer && ` · issuer ${cert.issuer}`}
            </span>
          </>
        ) : (
          <span className="muted text-xs">No certificate seen (HTTPS and LDAPS only)</span>
        )}
      </div>
    </div>
  );
}

/** The chart's numbers as a table, for keyboard and screen-reader users. */
function LatencyTable({ series }: { series: LatencySeriesResponse }) {
  if (series.points.length === 0) return null;
  return (
    <details>
      <summary className="cursor-pointer text-[13px]" style={{ color: 'var(--ac)' }}>
        View as table
      </summary>
      <div className="mt-2 max-h-72 overflow-auto">
        <table className="tbl" aria-label="Response time by period">
          <thead>
            <tr>
              <th scope="col">Period starting (ET)</th>
              <th scope="col" className="num">
                Average
              </th>
              <th scope="col" className="num">
                Checks
              </th>
              <th scope="col" className="num">
                Failed
              </th>
            </tr>
          </thead>
          <tbody>
            {[...series.points].reverse().map((p) => (
              <tr key={p.at}>
                <td className="mono">{formatLogTime(p.at)}</td>
                <td className="mono num">{formatLatency(p.avgLatencyMs)}</td>
                <td className="mono num">{p.checks}</td>
                <td className="mono num">{p.failures}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {series.events.length > 0 && (
          <ul className="tx2 mt-2 text-[13px]">
            {series.events.map((e) => (
              <li key={`${e.at}-${e.to}`}>
                {formatLogTime(e.at)}: {e.from} → {e.to}
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}

function ResultsCard({
  results,
  isError,
}: {
  results: CheckResultDto[] | undefined;
  isError: boolean;
}) {
  const [failedOnly, setFailedOnly] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const rows = (results ?? []).filter((r) => !failedOnly || !r.ok);
  const visible = showAll ? rows : rows.slice(0, FIRST_ROWS);
  return (
    <section className="card overflow-hidden" aria-labelledby="sec-results">
      <div className="flex flex-wrap items-center gap-3 border-b border-bd px-5 py-3">
        <h2 className="h2" id="sec-results">
          Last 50 checks
        </h2>
        <span className="muted text-xs">Raw results kept 14 days</span>
        <div className="seg-ctl ml-auto" role="group" aria-label="Filter results">
          <button type="button" aria-pressed={!failedOnly} onClick={() => setFailedOnly(false)}>
            All
          </button>
          <button type="button" aria-pressed={failedOnly} onClick={() => setFailedOnly(true)}>
            Failed only
          </button>
        </div>
      </div>
      {isError && <p className="err p-4">Couldn&apos;t load results.</p>}
      {results && rows.length === 0 && (
        <p className="muted p-4 text-[13px]">
          {failedOnly ? 'No failed checks.' : 'No checks yet.'}
        </p>
      )}
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="tbl" aria-label="Recent check results">
            <thead>
              <tr>
                <th scope="col">Time (ET)</th>
                <th scope="col">Result</th>
                <th scope="col" className="num">
                  Latency
                </th>
                <th scope="col">Message</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.id}>
                  <td className="mono">{formatLogTime(r.checkedAt)}</td>
                  <td>
                    <span className={`bdg ${r.ok ? 'k-g' : 'k-r'}`}>{r.ok ? 'OK' : 'Failed'}</span>
                  </td>
                  <td className="mono num">{formatLatency(r.latencyMs)}</td>
                  <td
                    className="mono"
                    style={{ whiteSpace: 'normal', color: r.ok ? undefined : 'var(--r)' }}
                  >
                    {r.message}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > FIRST_ROWS && (
        <div className="flex items-center gap-3 border-t border-bd px-5 py-2.5 text-[13px]">
          <span className="muted">
            Showing {visible.length} of {rows.length}
          </span>
          <button className="btn btn-sm btn-g" type="button" onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Show fewer' : `Show all ${rows.length}`}
          </button>
        </div>
      )}
    </section>
  );
}
