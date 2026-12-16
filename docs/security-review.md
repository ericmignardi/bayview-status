# Security review

Phase 7 security pass, run on 15 Dec 2026 against the Docker demo (`npm run demo`) and the
test suites. It covers what PLAN Phase 7 asks for: secrets kept out of logs, security
headers, the sign-in rate limit, and a dependency audit. The table at the end lists the
controls the earlier phases built, with the test that guards each one.

## Results

| Check | How | Result |
|---|---|---|
| Secrets never in logs | Sent marker values through the running demo: a wrong password, the demo admin password, and a Discord webhook URL with a marker token (on a disabled channel, deleted afterwards). Then searched every `app` and `worker` log line (2,576 lines) for the markers and for the session cookie value. | No match. No API response (sign-in, channel create and list, the 400 for a bad URL, the audit log) echoed a marker either. |
| Redaction paths | `packages/core/src/logging/redact.ts` lists the paths pino censors: cookies, the `Authorization` header, `Set-Cookie`, and every `password`, `passwordHash`, `secret`, `bindPassword`, `webhookUrl` and env secret field. | Covered by `packages/core/test/redact.test.ts` and `apps/worker/test/logger.test.ts`. |
| Headers | `curl -I http://localhost:3000/` | `Content-Security-Policy` (`script-src 'self'`, `object-src 'none'`, `frame-ancestors 'self'`), `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`. No `X-Powered-By`. Guarded by `apps/api/test/health.test.ts` and `web.test.ts`. |
| Sign-in rate limit | Repeated `POST /api/auth/sign-in` from one IP. | 429 once one IP passes 5 attempts in a minute (PRD US-01), with a friendly message. Guarded by `apps/api/test/auth.db.test.ts`. |
| Dependencies | `npm audit` and `npm audit --omit=dev` | 0 vulnerabilities in either. |

## Controls in place

| Control | Where | Test |
|---|---|---|
| Passwords hashed with argon2id (OWASP's first recommended setting) | `packages/core/src/auth/password.ts` | `packages/core/test` |
| Stored secrets (LDAP bind passwords, Discord webhook URLs) encrypted with AES-256-GCM; never returned by the API | `packages/core/src/crypto/secrets.ts`, `apps/api/src/routes/staff/notifications.ts` | core and API db tests |
| Session cookie: signed, `HttpOnly`, `SameSite=Lax`, `Secure` over HTTPS; 8 h idle expiry on the server | `apps/api/src/plugins/auth.ts` | `auth.db.test.ts` |
| CSRF: every state-changing call needs the `X-Requested-With: bayview-status` header, which a cross-site form can't send | API auth plugin | API tests |
| Role checks on the server (technicians can't manage users or settings) | API route guards | `apps/api/test`, `e2e/tests/roles.spec.ts` |
| Every API input validated with the shared Zod schemas | `packages/shared` | API tests |
| Public endpoints return only public fields; no hostnames, IPs or check details | `apps/api/src/routes/public` | `e2e/tests/status-page.spec.ts` (checks pages and API) |
| Docker images run as a non-root user; ports bound to `127.0.0.1` | `docker/Dockerfile`, `docker-compose.yml` | — |
| Audit log for sign-ins and every change to users, services, monitors, incidents, notification channels and demo outages | `packages/shared/src/audit.ts` | API db tests |

## Notes and limits

- The demo accounts and their passwords are public on purpose (README and sign-in page).
  Demo mode is for reviewers; lab mode never seeds them.
- `Strict-Transport-Security` goes out over plain HTTP too. Browsers ignore it there, so it
  only takes effect if the app is put behind HTTPS.
- The session cookie gets `Secure` only when the app itself sees an HTTPS request
  (`secure: 'auto'`). Fastify's `trustProxy` is off, so behind a reverse proxy that ends TLS
  the cookie would go out without `Secure`. The app is only served over plain HTTP today; to
  put it behind HTTPS, turn on `trustProxy` for that proxy (or end TLS in Fastify).
- Staff accounts are local only (PRD §3 non-goals). AD sign-in over LDAPS for an IT group
  is on the v2 list (PRD §6). The app runs on one machine and is not hosted publicly.
