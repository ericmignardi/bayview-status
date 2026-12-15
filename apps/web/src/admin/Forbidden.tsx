import { ArrowLeft, Lock } from 'lucide-react';
import { Link } from 'react-router';
import { PageHeader, useCurrentUser } from './AdminLayout.js';

/** What a technician sees on an admin-only page (design: Admin-Users-403). */
export function Forbidden({ title, what }: { title: string; what: string }) {
  return (
    <>
      <PageHeader title={title} />
      <div className="content">
        <div className="card empty">
          <span className="eic">
            <Lock className="ic" aria-hidden="true" />
          </span>
          <h2 className="h2">Admins only</h2>
          <p className="tx2 max-w-md">
            {what} needs an IT Admin account. You&apos;re signed in as a Technician. Ask an IT admin
            if you need access.
          </p>
          <Link className="btn" to="/admin">
            <ArrowLeft className="ic" aria-hidden="true" />
            Back to Dashboard
          </Link>
          <p className="muted mono">403 · Forbidden</p>
        </div>
      </div>
    </>
  );
}

/**
 * Wraps an admin-only page. The API enforces the role on every request anyway;
 * this just shows a clear message instead of a page full of 403 errors.
 */
export function AdminOnly({
  title,
  what,
  children,
}: {
  title: string;
  what: string;
  children: React.ReactNode;
}) {
  const user = useCurrentUser();
  return user.role === 'ADMIN' ? children : <Forbidden title={title} what={what} />;
}
