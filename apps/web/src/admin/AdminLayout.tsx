import type { SessionUser } from '@bayview/shared';
import {
  Bell,
  Boxes,
  FlaskConical,
  LayoutGrid,
  LogOut,
  ScrollText,
  Siren,
  Users,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { ROLE_LABEL } from '../components/Badges.js';
import { Logo } from '../components/Logo.js';
import { useDemoMode } from '../hooks/useAppConfig.js';
import { EventsProvider } from '../hooks/useEvents.js';
import { useSession, useSignOut } from '../hooks/useSession.js';
import { useDashboard } from './Dashboard.js';
import { initials } from '../lib/format.js';

/** The signed-in user, for pages inside the layout (the layout guarantees one). */
export function useCurrentUser(): SessionUser {
  const { data } = useSession();
  if (!data) throw new Error('useCurrentUser used outside the signed-in layout');
  return data;
}

function NavItem({ to, icon, children }: { to: string; icon: ReactNode; children: ReactNode }) {
  return (
    <li>
      {/* NavLink sets aria-current="page", which the design's .nav styles. */}
      <NavLink to={to} end>
        {icon}
        {children}
      </NavLink>
    </li>
  );
}

/**
 * Protected /admin shell (design: sidebar + main). Sends signed-out visitors to the
 * sign-in page and remembers where they were going.
 */
export function AdminLayout() {
  const session = useSession();
  const signOut = useSignOut();
  const navigate = useNavigate();
  const location = useLocation();
  const demoMode = useDemoMode();

  if (session.isPending) {
    return (
      <p className="muted p-6" role="status">
        Loading…
      </p>
    );
  }
  if (session.isError) {
    return (
      <div className="callout k-r m-6" role="alert">
        Couldn&apos;t reach the server. Check that the API is running, then reload.
      </div>
    );
  }
  const user = session.data;
  if (!user) return <Navigate to="/admin/sign-in" replace state={{ from: location.pathname }} />;

  const icon = (Icon: typeof Users) => <Icon className="ic" aria-hidden="true" />;
  return (
    // One live event stream for the whole signed-in app (SSE → query invalidation).
    <EventsProvider>
      <div className="shell">
        <nav className="side" aria-label="Staff navigation">
          <div className="px-2 pt-1 pb-3.5">
            <Logo subtitle="Staff" />
          </div>
          <p className="navh">Operate</p>
          <ul className="nav">
            <NavItem to="/admin" icon={icon(LayoutGrid)}>
              Dashboard
            </NavItem>
            <li>
              <NavLink to="/admin/incidents">
                {icon(Siren)}
                Incidents
                <OpenIncidentCount />
              </NavLink>
            </li>
          </ul>
          {user.role === 'ADMIN' && (
            <>
              <p className="navh">Configure</p>
              <ul className="nav">
                <NavItem to="/admin/services" icon={icon(Boxes)}>
                  Services
                </NavItem>
                <NavItem to="/admin/notifications" icon={icon(Bell)}>
                  Notifications
                </NavItem>
                <NavItem to="/admin/users" icon={icon(Users)}>
                  Users
                </NavItem>
                <NavItem to="/admin/audit" icon={icon(ScrollText)}>
                  Audit log
                </NavItem>
              </ul>
            </>
          )}
          {demoMode && user.role === 'ADMIN' && (
            <>
              <p className="navh">Demo</p>
              <ul className="nav">
                <NavItem to="/admin/demo" icon={icon(FlaskConical)}>
                  Demo controls
                </NavItem>
              </ul>
            </>
          )}
          <div className="who mt-auto flex items-center gap-2.5 border-t border-bd px-2 pt-3">
            <span
              className="inline-flex size-8 items-center justify-center rounded-full bg-sf3 text-xs font-bold text-tx2"
              aria-hidden="true"
            >
              {initials(user.name)}
            </span>
            <span className="flex min-w-0 flex-col leading-tight">
              <span className="truncate text-[13px] font-semibold">{user.name}</span>
              <span className="muted text-xs">{ROLE_LABEL[user.role]}</span>
            </span>
            <button
              className="ibtn ml-auto"
              type="button"
              aria-label="Sign out"
              title="Sign out"
              disabled={signOut.isPending}
              onClick={() =>
                signOut.mutate(undefined, {
                  onSettled: () => void navigate('/admin/sign-in', { replace: true }),
                })
              }
            >
              <LogOut className="ic" aria-hidden="true" />
            </button>
          </div>
        </nav>
        <main className="main">
          {demoMode && <DemoBanner isAdmin={user.role === 'ADMIN'} />}
          <Outlet />
        </main>
      </div>
    </EventsProvider>
  );
}

/** Page title bar (design: .topbar). */
export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <header className="topbar">
      <h1 className="h1">{title}</h1>
      {actions && <div className="ml-auto flex gap-2">{actions}</div>}
    </header>
  );
}

/**
 * Unacknowledged incidents, as a red count on the Incidents link (design: sidebar). Uses the
 * dashboard query, which live events already keep fresh.
 */
function OpenIncidentCount() {
  const { data } = useDashboard();
  const count = data?.pinnedIncidents.length ?? 0;
  if (count === 0) return null;
  return (
    <span className="cnt k-r" aria-label={`${count} unacknowledged`}>
      {count}
    </span>
  );
}

/** US-21: every staff page says it's a demo (design: .bnr-demo). */
function DemoBanner({ isAdmin }: { isAdmin: boolean }) {
  return (
    <div className="bnr bnr-demo" role="note">
      <FlaskConical className="ic" aria-hidden="true" />
      <strong>Demo mode</strong>
      <span className="tx2">
        All checks and history are simulated.
        {isAdmin ? (
          <>
            {' '}
            Trigger outages from <Link to="/admin/demo">Demo controls</Link>.
          </>
        ) : (
          ' An admin can trigger outages from Demo controls.'
        )}
      </span>
    </div>
  );
}
