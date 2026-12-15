import type { IncidentSummaryDto } from '@bayview/shared';
import { BellRing } from 'lucide-react';
import { Link } from 'react-router';
import { useAcknowledge } from '../admin/Incidents.js';
import { errorMessage } from '../lib/form.js';
import { formatAgo, formatTime } from '../lib/format.js';
import { ImpactBadge, IncidentStatusBadge, SourceChip } from './Badges.js';

/**
 * Open incidents nobody has acknowledged yet, pinned at the top of the dashboard
 * (US-05, US-11; design: Admin-Dashboard → "Needs acknowledgement").
 */
export function PinnedIncidents({
  incidents,
  now,
}: {
  incidents: readonly IncidentSummaryDto[];
  now: number;
}) {
  const acknowledge = useAcknowledge();
  if (incidents.length === 0) return null;
  return (
    <section
      aria-labelledby="pinned"
      className="flex flex-col gap-2.5 rounded-[10px] border px-3.5 py-3"
      style={{ borderColor: 'var(--r)', background: 'var(--r-bg)' }}
    >
      <h2 id="pinned" className="sec-l flex items-center gap-1.5" style={{ color: 'var(--r)' }}>
        <BellRing className="ic" aria-hidden="true" />
        Needs acknowledgement · {incidents.length}
      </h2>
      {acknowledge.isError && (
        <p className="err" role="alert">
          {errorMessage(acknowledge.error)}
        </p>
      )}
      {incidents.map((i) => (
        <div key={i.id} className="card flex flex-wrap items-center gap-4 px-3.5 py-3">
          <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Link to={`/admin/incidents/${i.id}`} className="text-[15px] font-bold text-tx">
                {i.title}
              </Link>
              <IncidentStatusBadge status={i.status} />
              <ImpactBadge impact={i.impact} />
              <SourceChip source={i.source} />
            </div>
            <p className="tx2 text-[13px]">
              {i.services.map((s) => s.name).join(', ')} · opened{' '}
              <span className="mono">{formatTime(i.startedAt)}</span> ({formatAgo(i.startedAt, now)}
              )
            </p>
          </div>
          <div className="flex gap-2">
            <Link className="btn" to={`/admin/incidents/${i.id}`}>
              Open
            </Link>
            <button
              className="btn btn-p"
              type="button"
              aria-label={`Acknowledge ${i.title}`}
              disabled={acknowledge.isPending}
              onClick={() => acknowledge.mutate(i.id)}
            >
              Acknowledge
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
