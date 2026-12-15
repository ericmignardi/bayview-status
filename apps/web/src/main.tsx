import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';
import { SESSION_KEY } from './hooks/useSession.js';
import { isApiError } from './lib/api.js';
import { router } from './router.js';
import './index.css';

// If any request comes back 401, the session has expired: forget the user, and the
// admin layout sends them to the sign-in page (remembering where they were).
function onApiError(err: unknown) {
  if (isApiError(err, 401)) queryClient.setQueryData(SESSION_KEY, null);
}

const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: onApiError }),
  mutationCache: new MutationCache({ onError: onApiError }),
  defaultOptions: {
    queries: {
      // Don't retry client errors (401/403/404/400); do retry network blips once.
      retry: (count, err) => !(isApiError(err) && err.status < 500) && count < 1,
      refetchOnWindowFocus: false,
    },
  },
});

const root = document.getElementById('root');
if (!root) throw new Error('#root element missing from index.html');

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
