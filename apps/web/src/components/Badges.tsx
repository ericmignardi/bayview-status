import type { IncidentImpact, IncidentSource, IncidentStatus, Role } from '@bayview/shared';
import {
  CircleAlert,
  CircleCheck,
  CircleDot,
  CircleSlash,
  Eye,
  Search,
  ShieldCheck,
  TriangleAlert,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

// Status is never shown by colour alone: every badge has an icon and text (PRD §8).

export const ROLE_LABEL: Record<Role, string> = { ADMIN: 'Admin', TECHNICIAN: 'Technician' };

export function RoleBadge({ role }: { role: Role }) {
  const Icon = role === 'ADMIN' ? ShieldCheck : Wrench;
  return (
    <span className={`bdg ${role === 'ADMIN' ? 'k-ac' : 'k-n'}`}>
      <Icon className="ic" aria-hidden="true" />
      {ROLE_LABEL[role]}
    </span>
  );
}

export function AccountBadge({ isActive }: { isActive: boolean }) {
  const Icon = isActive ? CircleCheck : CircleSlash;
  return (
    <span className={`bdg ${isActive ? 'k-g' : 'k-n'}`}>
      <Icon className="ic" aria-hidden="true" />
      {isActive ? 'Active' : 'Disabled'}
    </span>
  );
}

interface Look {
  label: string;
  kind: string;
  Icon: LucideIcon;
}

/** Incident status colours from the design's Components page. */
export const INCIDENT_STATUS: Record<IncidentStatus, Look> = {
  INVESTIGATING: { label: 'Investigating', kind: 'k-b', Icon: Search },
  IDENTIFIED: { label: 'Identified', kind: 'k-b', Icon: CircleDot },
  MONITORING: { label: 'Monitoring', kind: 'k-a', Icon: Eye },
  RESOLVED: { label: 'Resolved', kind: 'k-g', Icon: CircleCheck },
};

const IMPACT: Record<IncidentImpact, Look> = {
  MINOR: { label: 'Minor', kind: 'k-a', Icon: TriangleAlert },
  MAJOR: { label: 'Major', kind: 'k-r', Icon: CircleAlert },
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

export function IncidentStatusBadge({
  status,
  large,
}: {
  status: IncidentStatus;
  large?: boolean;
}) {
  return <Badge look={INCIDENT_STATUS[status]} large={large} />;
}

export function ImpactBadge({ impact }: { impact: IncidentImpact }) {
  return <Badge look={IMPACT[impact]} />;
}

export function SourceChip({ source }: { source: IncidentSource }) {
  return (
    <span
      className="chip"
      title={source === 'AUTO' ? 'Opened by a failing check' : 'Opened by staff'}
    >
      {source}
    </span>
  );
}

export function UnacknowledgedBadge() {
  return (
    <span className="bdg k-r">
      <CircleAlert className="ic" aria-hidden="true" />
      Unacknowledged
    </span>
  );
}
