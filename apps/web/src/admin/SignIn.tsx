import { signInRequestSchema } from '@bayview/shared';
import { CircleAlert, Clock } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { Field } from '../components/Field.js';
import { Logo } from '../components/Logo.js';
import { useSession, useSignIn } from '../hooks/useSession.js';
import { isApiError } from '../lib/api.js';
import { zodFieldErrors } from '../lib/form.js';

type Alert = { kind: 'error' | 'limited'; message: string } | null;

/** Where to go after signing in: the page that sent us here, if it was a staff page. */
function returnTo(state: unknown): string {
  const from = (state as { from?: unknown } | null)?.from;
  return typeof from === 'string' && from.startsWith('/admin') ? from : '/admin';
}

/** US-01 (design: Admin-Sign-In). */
export function SignIn() {
  const session = useSession();
  const signIn = useSignIn();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [alert, setAlert] = useState<Alert>(null);
  const [waitSec, setWaitSec] = useState(0);

  // "Try again in 48 s" countdown after a 429.
  useEffect(() => {
    if (waitSec <= 0) return;
    const timer = setTimeout(() => setWaitSec((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [waitSec]);

  if (session.data) return <Navigate to={returnTo(location.state)} replace />;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setAlert(null);
    const parsed = signInRequestSchema.safeParse({ email, password });
    if (!parsed.success) return setFieldErrors(zodFieldErrors(parsed.error));
    setFieldErrors({});
    signIn.mutate(parsed.data, {
      onSuccess: () => void navigate(returnTo(location.state), { replace: true }),
      onError: (err) => {
        if (isApiError(err, 429)) {
          setAlert({ kind: 'limited', message: err.message });
          setWaitSec(err.retryAfterSec ?? 60);
        } else if (isApiError(err, 401)) {
          setAlert({ kind: 'error', message: `${err.message}.` });
        } else {
          setAlert({ kind: 'error', message: "Couldn't reach the server. Try again." });
        }
      },
    });
  }

  const invalid = alert?.kind === 'error';
  return (
    <main className="flex flex-1 items-center justify-center p-4">
      <div className="card flex w-full max-w-[400px] flex-col gap-5 p-7">
        <div className="flex flex-col gap-3">
          <Logo subtitle="Staff sign-in" />
          <p className="tx2">Sign in to monitor systems and work incidents.</p>
        </div>

        {alert && (
          <div className={`callout ${alert.kind === 'limited' ? 'k-a' : 'k-r'}`} role="alert">
            {alert.kind === 'limited' ? (
              <Clock className="ic" aria-hidden="true" />
            ) : (
              <CircleAlert className="ic" aria-hidden="true" />
            )}
            <span>{alert.message}</span>
          </div>
        )}

        <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
          <Field
            label="Email"
            type="email"
            autoComplete="username"
            placeholder="you@bayview.local"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            errors={fieldErrors.email}
            invalid={invalid}
          />
          <Field
            label="Password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            errors={fieldErrors.password}
            invalid={invalid}
          />
          <button
            className="btn btn-p btn-lg"
            type="submit"
            disabled={signIn.isPending || waitSec > 0}
          >
            {waitSec > 0
              ? `Try again in ${waitSec} s`
              : signIn.isPending
                ? 'Signing in…'
                : 'Sign in'}
          </button>
        </form>

        <p className="muted text-[13px]">
          Staff accounts are local to Bayview Status. Forgot your password? Ask an IT admin to reset
          it.
        </p>
      </div>
    </main>
  );
}
