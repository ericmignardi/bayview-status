import { healthResponseSchema, type HealthResponse } from '@bayview/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';

type HealthState =
  { kind: 'loading' } | { kind: 'ok'; data: HealthResponse } | { kind: 'error'; message: string };

/** Stands in for the public status page (Phase 5); proves the web → API wiring. */
export function Placeholder() {
  const [health, setHealth] = useState<HealthState>({ kind: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/health', { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`API responded ${res.status}`);
        return healthResponseSchema.parse(await res.json());
      })
      .then((data) => setHealth({ kind: 'ok', data }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setHealth({ kind: 'error', message: err instanceof Error ? err.message : String(err) });
      });
    return () => controller.abort();
  }, []);

  return (
    <main
      style={{
        fontFamily: 'system-ui, sans-serif',
        maxWidth: 640,
        margin: '4rem auto',
        padding: '0 1rem',
      }}
    >
      <h1>Bayview Status</h1>
      <p>The public status page arrives in a later phase.</p>
      <p>
        <Link to="/admin">Staff sign-in →</Link>
      </p>
      <p role="status" aria-live="polite">
        {health.kind === 'loading' && 'Checking API…'}
        {health.kind === 'ok' &&
          `✔ API is up (uptime ${health.data.uptimeSec} s, ${health.data.time})`}
        {health.kind === 'error' && `✖ API unreachable: ${health.message}`}
      </p>
    </main>
  );
}
