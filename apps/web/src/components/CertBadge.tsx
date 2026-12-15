import type { CertLevel } from '@bayview/shared';
import { ShieldAlert, ShieldCheck, ShieldX } from 'lucide-react';

const LOOK: Record<CertLevel, { kind: string; Icon: typeof ShieldCheck }> = {
  ok: { kind: 'k-g', Icon: ShieldCheck },
  warning: { kind: 'k-a', Icon: ShieldAlert }, // ≤ 30 days (US-06: amber)
  critical: { kind: 'k-r', Icon: ShieldAlert }, // ≤ 7 days (red)
  expired: { kind: 'k-r', Icon: ShieldX },
};

/** Certificate expiry with icon + text + colour (never colour alone). */
export function CertBadge({ level, daysRemaining }: { level: CertLevel; daysRemaining: number }) {
  const { kind, Icon } = LOOK[level];
  const text =
    level === 'expired'
      ? `Expired ${Math.abs(daysRemaining)} day${Math.abs(daysRemaining) === 1 ? '' : 's'} ago`
      : daysRemaining === 0
        ? 'Expires today'
        : `Expires in ${daysRemaining} day${daysRemaining === 1 ? '' : 's'}`;
  return (
    <span className={`bdg bdg-lg ${kind}`}>
      <Icon className="ic" aria-hidden="true" />
      {text}
    </span>
  );
}
