import { Activity } from 'lucide-react';
import { PageHeader, useCurrentUser } from './AdminLayout.js';

/** Placeholder until the live dashboard (Phase 3). */
export function AdminHome() {
  const user = useCurrentUser();
  return (
    <>
      <PageHeader title="Dashboard" />
      <div className="content">
        <div className="card empty">
          <span className="eic">
            <Activity className="ic" aria-hidden="true" />
          </span>
          <h2 className="h2">Welcome, {user.name}</h2>
          <p className="tx2 max-w-md">
            Monitors and the live dashboard aren&apos;t built yet.
            {user.role === 'ADMIN'
              ? ' For now you can manage staff accounts and review the audit log.'
              : ' Check back once monitoring is set up.'}
          </p>
        </div>
      </div>
    </>
  );
}
