import { createBrowserRouter, Link } from 'react-router';
import { AdminHome } from './admin/AdminHome.js';
import { AdminLayout } from './admin/AdminLayout.js';
import { AuditLog } from './admin/AuditLog.js';
import { AdminOnly } from './admin/Forbidden.js';
import { SignIn } from './admin/SignIn.js';
import { Users } from './admin/Users.js';
import { Placeholder } from './public/Placeholder.js';

function NotFound() {
  return (
    <main className="content items-start">
      <h1 className="h1">Page not found</h1>
      <Link to="/">Go to the status page</Link>
    </main>
  );
}

export const router = createBrowserRouter([
  { path: '/', element: <Placeholder /> }, // public status page arrives in Phase 5
  { path: '/admin/sign-in', element: <SignIn /> },
  {
    path: '/admin',
    element: <AdminLayout />,
    children: [
      { index: true, element: <AdminHome /> },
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
    ],
  },
  { path: '*', element: <NotFound /> },
]);
