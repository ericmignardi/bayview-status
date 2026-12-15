import { createBrowserRouter, Link } from 'react-router';
import { AdminLayout } from './admin/AdminLayout.js';
import { AuditLog } from './admin/AuditLog.js';
import { Dashboard } from './admin/Dashboard.js';
import { DemoControls } from './admin/DemoControls.js';
import { IncidentDetail } from './admin/IncidentDetail.js';
import { Incidents } from './admin/Incidents.js';
import { AdminOnly } from './admin/Forbidden.js';
import { MonitorDetail } from './admin/MonitorDetail.js';
import { MonitorFormPage } from './admin/MonitorForm.js';
import { Notifications } from './admin/Notifications.js';
import { Services } from './admin/Services.js';
import { SignIn } from './admin/SignIn.js';
import { Users } from './admin/Users.js';
import { PublicIncidentPage } from './public/PublicIncidentPage.js';
import { StatusPage } from './public/StatusPage.js';

function NotFound() {
  return (
    <main className="content items-start">
      <h1 className="h1">Page not found</h1>
      <Link to="/">Go to the status page</Link>
    </main>
  );
}

export const router = createBrowserRouter([
  // Public pages (US-16, US-17): no sign-in.
  { path: '/', element: <StatusPage /> },
  { path: '/incidents/:id', element: <PublicIncidentPage /> },
  { path: '/admin/sign-in', element: <SignIn /> },
  {
    path: '/admin',
    element: <AdminLayout />,
    children: [
      { index: true, element: <Dashboard /> },
      { path: 'incidents', element: <Incidents /> },
      { path: 'incidents/:id', element: <IncidentDetail /> },
      { path: 'monitors/:id', element: <MonitorDetail /> },
      {
        path: 'monitors/new',
        element: (
          <AdminOnly title="Add monitor" what="Adding monitors">
            <MonitorFormPage />
          </AdminOnly>
        ),
      },
      {
        path: 'monitors/:id/edit',
        element: (
          <AdminOnly title="Edit monitor" what="Editing monitors">
            <MonitorFormPage />
          </AdminOnly>
        ),
      },
      {
        path: 'services',
        element: (
          <AdminOnly title="Services & groups" what="Managing services">
            <Services />
          </AdminOnly>
        ),
      },
      {
        path: 'notifications',
        element: (
          <AdminOnly title="Notifications" what="Managing notifications">
            <Notifications />
          </AdminOnly>
        ),
      },
      {
        path: 'users',
        element: (
          <AdminOnly title="Users" what="Managing users">
            <Users />
          </AdminOnly>
        ),
      },
      {
        path: 'audit',
        element: (
          <AdminOnly title="Audit log" what="Reading the audit log">
            <AuditLog />
          </AdminOnly>
        ),
      },
      {
        // The nav only links here in demo mode; outside it the API answers 404.
        path: 'demo',
        element: (
          <AdminOnly title="Demo controls" what="Using demo controls">
            <DemoControls />
          </AdminOnly>
        ),
      },
    ],
  },
  { path: '*', element: <NotFound /> },
]);
