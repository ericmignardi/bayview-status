import {
  auditActionSchema,
  auditListResponseSchema,
  userListResponseSchema,
  type AuditEntryDto,
} from '@bayview/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CircleAlert } from 'lucide-react';
import { Fragment, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../lib/api.js';
import { errorMessage } from '../lib/form.js';
import { formatFull, formatLogTime } from '../lib/format.js';
import { PageHeader } from './AdminLayout.js';

const PAGE_SIZE = 25;

/** Actions grouped by their prefix for the filter (auth.*, user.*, ...). */
const ACTION_GROUPS = Object.entries(
  Object.groupBy(auditActionSchema.options, (action) => action.split('.')[0] ?? action),
);

function entityLabel(entry: AuditEntryDto): string {
  const email = typeof entry.details.email === 'string' ? entry.details.email : null;
  const type = entry.entityType.charAt(0).toUpperCase() + entry.entityType.slice(1);
  return email
    ? `${type} ${email}`
    : entry.entityId
      ? `${type} ${entry.entityId.slice(0, 8)}`
      : type;
}

/** US-19 (design: Admin-Audit-Log). Read-only. */
export function AuditLog() {
  const [params, setParams] = useSearchParams();
  const userId = params.get('userId') ?? '';
  const action = params.get('action') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [expanded, setExpanded] = useState<string | null>(null);

  const users = useQuery({
    queryKey: ['users'],
    queryFn: () => api.get('/api/users', userListResponseSchema).then((r) => r.users),
  });

  const log = useQuery({
    queryKey: ['audit', { userId, action, page }],
    queryFn: () => {
      const query = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
      if (userId) query.set('userId', userId);
      if (action) query.set('action', action);
      return api.get(`/api/audit?${query.toString()}`, auditListResponseSchema);
    },
    placeholderData: keepPreviousData, // keep the old page visible while the next loads
  });

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = new URLSearchParams();
    for (const key of ['userId', 'action']) {
      const value = form.get(key);
      if (typeof value === 'string' && value) next.set(key, value);
    }
    setParams(next);
  }

  const goTo = (n: number) => {
    const next = new URLSearchParams(params);
    next.set('page', String(n));
    setParams(next);
  };

  const total = log.data?.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const from = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const to = Math.min(page * PAGE_SIZE, total);

  return (
    <>
      <PageHeader title="Audit log" />
      <div className="content">
        {/* key: re-mount the form when the URL changes so the selects show the active filter */}
        <form
          key={`${userId}|${action}`}
          className="flex flex-wrap items-end gap-3"
          onSubmit={applyFilters}
          aria-label="Filter the audit log"
        >
          <div className="field w-56">
            <label htmlFor="audit-user">User</label>
            <select id="audit-user" name="userId" className="inp" defaultValue={userId}>
              <option value="">All users</option>
              {users.data?.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.email})
                </option>
              ))}
            </select>
          </div>
          <div className="field w-56">
            <label htmlFor="audit-action">Action</label>
            <select id="audit-action" name="action" className="inp" defaultValue={action}>
              <option value="">All actions</option>
              {ACTION_GROUPS.map(([group, actions]) => (
                <optgroup key={group} label={`${group}.*`}>
                  {actions?.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <button className="btn" type="submit">
            Apply
          </button>
          <button className="btn btn-g" type="button" onClick={() => setParams({})}>
            Clear
          </button>
        </form>

        {log.isError && (
          <div className="callout k-r" role="alert">
            <CircleAlert className="ic" aria-hidden="true" />
            {errorMessage(log.error)}
          </div>
        )}

        <div className="card overflow-x-auto">
          <table className="tbl" aria-label="Audit log" aria-busy={log.isFetching}>
            <thead>
              <tr>
                <th scope="col">Time (ET)</th>
                <th scope="col">User</th>
                <th scope="col">Action</th>
                <th scope="col">Entity</th>
                <th scope="col">Details</th>
              </tr>
            </thead>
            <tbody>
              {log.isPending && (
                <tr>
                  <td colSpan={5} className="muted">
                    Loading…
                  </td>
                </tr>
              )}
              {log.data?.entries.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    No entries match these filters.
                  </td>
                </tr>
              )}
              {log.data?.entries.map((entry) => {
                const open = expanded === entry.id;
                const detailsId = `audit-${entry.id}`;
                return (
                  <Fragment key={entry.id}>
                    <tr>
                      <td className="mono tx2" title={formatFull(entry.createdAt)}>
                        {formatLogTime(entry.createdAt)}
                      </td>
                      <td>
                        {entry.user?.name ?? <span className="muted">System / anonymous</span>}
                      </td>
                      <td>
                        <span className="chip">{entry.action}</span>
                      </td>
                      <td>{entityLabel(entry)}</td>
                      <td>
                        <button
                          className="btn btn-sm btn-g"
                          type="button"
                          aria-expanded={open}
                          aria-controls={detailsId}
                          onClick={() => setExpanded(open ? null : entry.id)}
                        >
                          {open ? (
                            <ChevronUp className="ic" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="ic" aria-hidden="true" />
                          )}
                          {open ? 'Hide' : 'Show'}
                        </button>
                      </td>
                    </tr>
                    {open && (
                      <tr id={detailsId}>
                        <td colSpan={5} className="bg-sf2">
                          <dl className="kv mono whitespace-normal">
                            <dt>ip</dt>
                            <dd>{entry.ip}</dd>
                            {entry.entityId && (
                              <>
                                <dt>entityId</dt>
                                <dd>{entry.entityId}</dd>
                              </>
                            )}
                            {Object.entries(entry.details).map(([key, value]) => (
                              <Fragment key={key}>
                                <dt>{key}</dt>
                                <dd className="break-all">
                                  {typeof value === 'string' ? value : JSON.stringify(value)}
                                </dd>
                              </Fragment>
                            ))}
                          </dl>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-bd px-3 py-2.5">
            <span className="muted text-[13px]">
              {from}–{to} of {total} · read-only
            </span>
            <nav className="flex items-center gap-1.5" aria-label="Pagination">
              <button
                className="btn btn-sm"
                type="button"
                disabled={page <= 1}
                onClick={() => goTo(page - 1)}
              >
                <ChevronLeft className="ic" aria-hidden="true" />
                Previous
              </button>
              <span className="muted px-1 text-[13px]" aria-current="page">
                Page {page} of {lastPage}
              </span>
              <button
                className="btn btn-sm"
                type="button"
                disabled={page >= lastPage}
                onClick={() => goTo(page + 1)}
              >
                Next
                <ChevronRight className="ic" aria-hidden="true" />
              </button>
            </nav>
          </div>
        </div>
      </div>
    </>
  );
}
