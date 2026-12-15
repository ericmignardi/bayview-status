import type { Role } from '@bayview/shared';
import { CircleCheck, CircleSlash, ShieldCheck, Wrench } from 'lucide-react';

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
