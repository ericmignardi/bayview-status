import type { IncidentDetailDto, IncidentUpdateDto } from '@bayview/shared';
import { Bot, CheckCheck, Globe, Lock, Play } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatDateTime, formatDuration, formatFull } from '../lib/format.js';
import { IncidentStatusBadge } from './Badges.js';

type Entry =
  | { kind: 'update'; at: string; update: IncidentUpdateDto }
  | { kind: 'event'; at: string; key: string; text: string };

/**
 * Updates plus the moments that aren't updates (opened, acknowledged), newest first
 * (design: Admin-Incident-Detail → Timeline).
 */
function entriesOf(incident: IncidentDetailDto): Entry[] {
  const services = incident.services.map((s) => s.name).join(', ');
  const entries: Entry[] = incident.updates.map((u) => ({
    kind: 'update',
    at: u.createdAt,
    update: u,
  }));
  entries.push({
    kind: 'event',
    key: 'opened',
    at: incident.startedAt,
    text:
      incident.source === 'AUTO'
        ? `Incident opened automatically: ${services} changed to Outage.`
        : `Incident opened by ${incident.createdBy?.name ?? 'a former user'}.`,
  });
  if (incident.acknowledgedAt) {
    entries.push({
      kind: 'event',
      key: 'ack',
      at: incident.acknowledgedAt,
      text: `Acknowledged by ${incident.acknowledgedBy?.name ?? 'a former user'} · MTTA ${formatDuration(incident.mttaMs)}`,
    });
  }
  // Newest first; for equal times keep the order things were written (stable sort, reversed).
  return entries
    .map((e, i) => ({ e, i }))
    .sort((a, b) => Date.parse(b.e.at) - Date.parse(a.e.at) || b.i - a.i)
    .map(({ e }) => e);
}

/** Every entry is labelled Public, Internal or System, never by colour alone. */
export function IncidentTimeline({ incident }: { incident: IncidentDetailDto }) {
  const entries = entriesOf(incident);
  return (
    <ol className="m-0 list-none p-0">
      {entries.map((entry, index) => {
        const last = index === entries.length - 1;
        if (entry.kind === 'event') {
          return (
            <Item
              key={entry.key}
              last={last}
              dot="k-n"
              icon={entry.key === 'ack' ? CheckCheck : Play}
            >
              <div className="flex flex-col gap-1.5 py-2.5">
                <Meta label="System" kind="k-n" who="System" at={entry.at} />
                <p className="text-sm">{entry.text}</p>
              </div>
            </Item>
          );
        }
        const u = entry.update;
        const system = u.author === null;
        const automated = system && u.message.startsWith('Automated:');
        if (u.isPublic) {
          return (
            <Item key={u.id} last={last} dot="k-ac" icon={Globe}>
              <div className="flex flex-col gap-1.5 rounded-lg border border-bd bg-sf px-3.5 py-3">
                <Meta label="Public" kind="k-ac" who={u.author?.name ?? 'System'} at={u.createdAt}>
                  <IncidentStatusBadge status={u.status} />
                </Meta>
                <p className="text-sm whitespace-pre-wrap">{u.message}</p>
                <p className="muted text-xs">Public · on the status page and sent to Discord</p>
              </div>
            </Item>
          );
        }
        if (system) {
          return (
            <Item key={u.id} last={last} dot="k-n" icon={Bot}>
              <div className="flex flex-col gap-1.5 py-2.5">
                <Meta
                  label="System"
                  kind="k-n"
                  who={automated ? 'Automated' : 'System'}
                  at={u.createdAt}
                />
                <p className="mono text-[12.5px] break-words whitespace-pre-wrap">{u.message}</p>
                <p className="muted text-xs">Internal</p>
              </div>
            </Item>
          );
        }
        return (
          <Item key={u.id} last={last} dot="k-n" icon={Lock}>
            <div className="flex flex-col gap-1.5 rounded-lg border border-dashed border-bd bg-sf2 px-3.5 py-3">
              <Meta
                label="Internal"
                kind="k-n"
                who={u.author?.name ?? 'A former user'}
                at={u.createdAt}
              />
              <p className="text-sm whitespace-pre-wrap">{u.message}</p>
            </div>
          </Item>
        );
      })}
    </ol>
  );
}

function Item({
  last,
  dot,
  icon: Icon,
  children,
}: {
  last: boolean;
  dot: string;
  icon: typeof Globe;
  children: ReactNode;
}) {
  return (
    <li className="grid grid-cols-[28px_minmax(0,1fr)] gap-3">
      <span className="flex flex-col items-center" aria-hidden="true">
        <span className={`bdg ${dot} mt-2 p-[5px]`}>
          <Icon className="ic" />
        </span>
        {!last && <span className="mt-1 w-0.5 flex-1 bg-bd" />}
      </span>
      <div className="pb-3.5">{children}</div>
    </li>
  );
}

function Meta({
  label,
  kind,
  who,
  at,
  children,
}: {
  label: string;
  kind: string;
  who: string;
  at: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className={`bdg ${kind}`}>{label}</span>
      <strong className="text-[13px]">{who}</strong>
      <time className="mono muted" dateTime={at} title={formatFull(at)}>
        {formatDateTime(at)}
      </time>
      {children}
    </div>
  );
}
