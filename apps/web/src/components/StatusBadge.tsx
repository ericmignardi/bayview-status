import type { MonitorStatus, MonitorType, ServiceStatus } from '@bayview/shared';
import {
  CircleCheck,
  CircleHelp,
  CirclePause,
  CircleX,
  Clock,
  type LucideIcon,
} from 'lucide-react';

// Status is never shown by colour alone: every badge has an icon and text (PRD §8).

interface Look {
  label: string;
  kind: string;
  Icon: LucideIcon;
}

export const MONITOR_STATUS: Record<MonitorStatus, Look> = {
  UP: { label: 'Up', kind: 'k-g', Icon: CircleCheck },
  DOWN: { label: 'Down', kind: 'k-r', Icon: CircleX },
  PENDING: { label: 'Pending', kind: 'k-b', Icon: Clock },
  PAUSED: { label: 'Paused', kind: 'k-n', Icon: CirclePause },
};

export const SERVICE_STATUS: Record<ServiceStatus, Look> = {
  OPERATIONAL: { label: 'Operational', kind: 'k-g', Icon: CircleCheck },
  OUTAGE: { label: 'Outage', kind: 'k-r', Icon: CircleX },
  UNKNOWN: { label: 'No data', kind: 'k-n', Icon: CircleHelp },
};

export const MONITOR_TYPE_LABEL: Record<MonitorType, string> = {
  HTTP: 'HTTP',
  TCP: 'TCP',
  DNS: 'DNS',
  LDAP: 'LDAP',
  PING: 'Ping',
  SIMULATED: 'Sim',
};

function Badge({ look, large }: { look: Look; large?: boolean | undefined }) {
  const { Icon } = look;
  return (
    <span className={`bdg ${look.kind}${large ? ' bdg-lg' : ''}`}>
      <Icon className="ic" aria-hidden="true" />
      {look.label}
    </span>
  );
}

export function MonitorStatusBadge({ status, large }: { status: MonitorStatus; large?: boolean }) {
  return <Badge look={MONITOR_STATUS[status]} large={large} />;
}

export function ServiceStatusBadge({ status }: { status: ServiceStatus }) {
  return <Badge look={SERVICE_STATUS[status]} />;
}

export function TypeChip({ type }: { type: MonitorType }) {
  return <span className="chip">{MONITOR_TYPE_LABEL[type]}</span>;
}
