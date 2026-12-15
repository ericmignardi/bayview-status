import {
  INCIDENT_LIMITS,
  incidentResponseSchema,
  incidentUpdateStatusSchema,
  postIncidentUpdateRequestSchema,
  type IncidentDetailDto,
  type IncidentUpdateStatus,
} from '@bayview/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, Info } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import {
  INCIDENT_STATUS,
  ImpactBadge,
  IncidentStatusBadge,
  SourceChip,
} from '../components/Badges.js';
import { IncidentTimeline } from '../components/IncidentTimeline.js';
import { useNow } from '../hooks/useNow.js';
import { api, isApiError } from '../lib/api.js';
import { formatDateTime, formatDuration, formatFull, formatLogTime } from '../lib/format.js';
import { apiFieldErrors, errorMessage, zodFieldErrors, type FieldErrors } from '../lib/form.js';
import { queryKeys } from '../lib/queryKeys.js';
import { useAcknowledge } from './Incidents.js';
import { ResolveIncidentDialog } from './ResolveIncidentDialog.js';

export function useIncident(id: string) {
  return useQuery({
    queryKey: queryKeys.incident(id),
    queryFn: () => api.get(`/api/incidents/${id}`, incidentResponseSchema),
  });
}

/** US-11 to US-14: one incident (design: Admin-Incident-Detail, Admin-Incident-Resolved). */
export function IncidentDetail() {
  const { id = '' } = useParams();
  const query = useIncident(id);
  const now = useNow(30_000);
  const [resolving, setResolving] = useState(false);
  const acknowledge = useAcknowledge();

  const incident = query.data?.incident;
  const resolved = incident?.status === 'RESOLVED';

  return (
    <>
      <header className="topbar">
        <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-1">
          <nav className="crumb" aria-label="Breadcrumb">
            <Link to={resolved ? '/admin/incidents?state=resolved' : '/admin/incidents'}>
              Incidents
            </Link>
          </nav>
          <h1 className="h1">Incident</h1>
        </div>
      </header>
      <div className="content">
        {query.isPending && <p className="muted">Loading incident…</p>}
        {query.isError && (
          <div className="callout k-r" role="alert">
            <CircleAlert className="ic" aria-hidden="true" />
            {isApiError(query.error, 404)
              ? 'This incident does not exist.'
              : errorMessage(query.error)}
          </div>
        )}

        {incident && (
          <>
            <section className="card flex flex-col gap-3 px-5 py-4.5" aria-labelledby="inc-title">
              <div className="flex flex-wrap items-start gap-4">
                <div className="flex flex-[1_1_520px] flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 id="inc-title" className="text-[22px] font-bold tracking-tight">
                      {incident.title}
                    </h2>
                    <IncidentStatusBadge status={incident.status} large />
                    <ImpactBadge impact={incident.impact} />
                    <SourceChip source={incident.source} />
                  </div>
                  <p className="tx2 text-[13px]">
                    Affects{' '}
                    <strong className="text-tx">
                      {incident.services.map((s) => s.name).join(', ')}
                    </strong>{' '}
                    · started{' '}
                    <time
                      className="mono"
                      dateTime={incident.startedAt}
                      title={formatFull(incident.startedAt)}
                    >
                      {formatDateTime(incident.startedAt, new Date(now))}
                    </time>{' '}
                    ET
                    {incident.acknowledgedBy && incident.acknowledgedAt && (
                      <>
                        {' '}
                        · acknowledged by{' '}
                        <strong className="text-tx">{incident.acknowledgedBy.name}</strong> at{' '}
                        <span className="mono">{formatLogTime(incident.acknowledgedAt)}</span>
                      </>
                    )}
                  </p>
                </div>
                {!resolved && (
                  <div className="flex flex-wrap gap-2">
                    {incident.acknowledgedAt ? (
                      <span className="btn dis" aria-disabled="true">
                        Acknowledged
                      </span>
                    ) : (
                      <button
                        className="btn btn-p"
                        type="button"
                        disabled={acknowledge.isPending}
                        onClick={() => acknowledge.mutate(incident.id)}
                      >
                        {acknowledge.isPending ? 'Acknowledging…' : 'Acknowledge'}
                      </button>
                    )}
                    <a className="btn" href="#composer">
                      Post update
                    </a>
                    <button
                      className={`btn${incident.acknowledgedAt ? ' btn-p' : ''}`}
                      type="button"
                      onClick={() => setResolving(true)}
                    >
                      Resolve…
                    </button>
                  </div>
                )}
              </div>
              {acknowledge.isError && (
                <div className="callout k-r" role="alert">
                  {errorMessage(acknowledge.error)}
                </div>
              )}
              <Metrics incident={incident} now={now} />
            </section>

            {resolved && (
              <>
                <div className="callout k-n border border-bd" role="note">
                  <Info className="ic" aria-hidden="true" />
                  <span className="tx2">
                    This incident is resolved and read-only. You can still add internal notes.
                  </span>
                </div>
                <section
                  className="card flex flex-col gap-2 px-4.5 py-4"
                  style={{ borderColor: 'var(--g)' }}
                  aria-labelledby="root-cause"
                >
                  <div className="flex items-center gap-2">
                    <h2 className="h2" id="root-cause">
                      Root cause
                    </h2>
                    <span className="bdg k-n">Internal</span>
                  </div>
                  <p className="text-sm whitespace-pre-wrap">{incident.rootCause}</p>
                </section>
              </>
            )}

            <div className="flex flex-wrap items-start gap-5">
              <div className="flex min-w-0 flex-[999_1_600px] flex-col gap-4">
                <Composer incident={incident} />
                <section aria-labelledby="tl">
                  <h2 className="sec-l mb-2.5" id="tl">
                    Timeline · newest first
                  </h2>
                  <IncidentTimeline incident={incident} />
                </section>
              </div>
              <aside className="flex max-w-[360px] flex-[1_1_300px] flex-col gap-3.5">
                <section className="card flex flex-col gap-2.5 px-4 py-3.5" aria-labelledby="aff">
                  <h2 className="sec-l" id="aff">
                    Affected
                  </h2>
                  <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                    {incident.services.map((s) => (
                      <li key={s.id}>
                        <strong>{s.name}</strong>
                      </li>
                    ))}
                  </ul>
                  <Link className="text-[13px]" to="/admin">
                    See their monitors on the dashboard
                  </Link>
                </section>
                <section
                  className="card flex flex-col gap-2.5 px-4 py-3.5"
                  aria-labelledby="timing"
                >
                  <h2 className="sec-l" id="timing">
                    Timing (ET)
                  </h2>
                  <dl className="kv mono text-[12.5px]">
                    <dt className="font-sans">Started</dt>
                    <dd>{formatLogTime(incident.startedAt)}</dd>
                    <dt className="font-sans">Acknowledged</dt>
                    <dd>
                      {incident.acknowledgedAt ? formatLogTime(incident.acknowledgedAt) : '—'}
                    </dd>
                    <dt className="font-sans">Resolved</dt>
                    <dd>{incident.resolvedAt ? formatLogTime(incident.resolvedAt) : '—'}</dd>
                    <dt className="font-sans">Source</dt>
                    <dd>
                      {incident.source === 'AUTO'
                        ? 'Auto · failing check'
                        : `Manual · ${incident.createdBy?.name ?? '—'}`}
                    </dd>
                  </dl>
                </section>
              </aside>
            </div>
          </>
        )}
      </div>
      {resolving && incident && !resolved && (
        <ResolveIncidentDialog incident={incident} onClose={() => setResolving(false)} />
      )}
    </>
  );
}

function Metrics({ incident, now }: { incident: IncidentDetailDto; now: number }) {
  const publicCount = incident.updates.filter((u) => u.isPublic).length;
  const internalCount = incident.updates.length - publicCount;
  const resolved = incident.status === 'RESOLVED';
  const stat = (label: string, value: string, muted = false) => (
    <div>
      <p className="muted text-xs">{label}</p>
      <p className={`mono text-base font-semibold${muted ? ' muted' : ''}`}>{value}</p>
    </div>
  );
  return (
    <div className="grid grid-cols-2 gap-2.5 border-t border-bd pt-3 sm:grid-cols-4">
      {stat(
        'MTTA',
        incident.mttaMs === null ? '— not yet' : formatDuration(incident.mttaMs),
        incident.mttaMs === null,
      )}
      {resolved
        ? stat('MTTR', formatDuration(incident.mttrMs))
        : stat('Open for', formatDuration(now - Date.parse(incident.startedAt)))}
      {resolved
        ? stat(
            'Resolved by',
            incident.updates.find((u) => u.status === 'RESOLVED' && u.isPublic)?.author?.name ??
              '—',
          )
        : stat('MTTR', '— after resolve', true)}
      {stat('Updates', `${publicCount} public · ${internalCount} internal`)}
    </div>
  );
}

/** Post update (US-12), or add an internal note once resolved (US-14). */
function Composer({ incident }: { incident: IncidentDetailDto }) {
  const queryClient = useQueryClient();
  const resolved = incident.status === 'RESOLVED';
  const [message, setMessage] = useState('');
  const [isPublic, setIsPublic] = useState(!resolved);
  const [status, setStatus] = useState<IncidentUpdateStatus | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const currentStatus = incidentUpdateStatusSchema.safeParse(incident.status).data;
  const chosenStatus = status ?? currentStatus;
  const publicNow = isPublic && !resolved;

  const post = useMutation({
    mutationFn: (body: unknown) =>
      api.post(`/api/incidents/${incident.id}/updates`, body, incidentResponseSchema),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.incident(incident.id), data);
      void queryClient.invalidateQueries({ queryKey: queryKeys.incidents });
      setMessage('');
      setStatus(null);
      setErrors({});
    },
    onError: (err) => setErrors(apiFieldErrors(err)),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const body = resolved
      ? { message, isPublic: false }
      : {
          message,
          isPublic,
          ...(chosenStatus && chosenStatus !== incident.status ? { status: chosenStatus } : {}),
        };
    const parsed = postIncidentUpdateRequestSchema.safeParse(body);
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    post.mutate(parsed.data);
  };

  const count = `${message.length.toLocaleString('en-CA')} / ${INCIDENT_LIMITS.message.toLocaleString('en-CA')}`;
  return (
    <section className="card px-4.5 py-4" aria-labelledby="composer">
      <form className="flex flex-col gap-3" onSubmit={onSubmit} noValidate>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="h2" id="composer" tabIndex={-1}>
            {resolved ? 'Add internal note' : 'Post update'}
          </h2>
          {!resolved && (
            <div className="seg-ctl ml-auto" role="radiogroup" aria-label="Visibility">
              {[true, false].map((value) => (
                <button
                  key={String(value)}
                  type="button"
                  role="radio"
                  aria-checked={isPublic === value}
                  onClick={() => setIsPublic(value)}
                >
                  {value ? 'Public' : 'Internal'}
                </button>
              ))}
            </div>
          )}
        </div>
        <label className="sr" htmlFor="update-message">
          Message
        </label>
        <textarea
          id="update-message"
          className={`inp${errors.message ? ' bad' : ''}`}
          rows={3}
          value={message}
          maxLength={INCIDENT_LIMITS.message}
          onChange={(e) => setMessage(e.target.value)}
          aria-invalid={errors.message ? true : undefined}
          aria-describedby={errors.message ? 'update-message-err' : 'update-hint'}
          placeholder={
            publicNow
              ? 'Plain language for staff: what is affected and what we are doing.'
              : 'Notes for the IT team. Not shown on the status page or sent to Discord.'
          }
        />
        {errors.message && (
          <p className="err" id="update-message-err">
            <CircleAlert className="ic" aria-hidden="true" />
            {errors.message.join(' ')}
          </p>
        )}
        {(errors.status ?? errors._) && (
          <p className="err">
            <CircleAlert className="ic" aria-hidden="true" />
            {[...(errors.status ?? []), ...(errors._ ?? [])].join(' ')}
          </p>
        )}
        {post.isError && !Object.keys(apiFieldErrors(post.error)).length && (
          <div className="callout k-r" role="alert">
            {errorMessage(post.error)}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          {!resolved && (
            <div className="flex items-center gap-2">
              <label htmlFor="update-status" className="lbl font-medium">
                New status
              </label>
              <select
                id="update-status"
                className="inp h-8 w-[150px]"
                value={chosenStatus}
                onChange={(e) => setStatus(incidentUpdateStatusSchema.parse(e.target.value))}
              >
                {incidentUpdateStatusSchema.options.map((s) => (
                  <option key={s} value={s}>
                    {INCIDENT_STATUS[s].label}
                  </option>
                ))}
              </select>
            </div>
          )}
          <p className="hint" id="update-hint">
            {publicNow
              ? 'Public updates appear on the status page within 30 s and are posted to Discord.'
              : 'Internal: visible to IT staff only.'}
          </p>
          <span className="hint mono ml-auto">{count}</span>
          <button className="btn btn-p" type="submit" disabled={post.isPending}>
            {post.isPending ? 'Posting…' : publicNow ? 'Post public update' : 'Add internal note'}
          </button>
        </div>
      </form>
    </section>
  );
}
