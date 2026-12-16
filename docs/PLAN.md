# PLAN: Bayview Status

How the app is built: architecture, stack, folder structure and a phased build plan. Story IDs (US-xx) refer to `PRD.md`.

**Total estimate:** about 14 working days at 3–4 h/day. Each phase ends in something you can run.

**Working rule:** at the end of every phase, write a short note in `docs/notes/phase-N.md` explaining in your own words how the pieces you just built work, then commit and push. If you can't explain something, ask Claude Code to walk you through it before moving on.

---

## 1. Architecture

```mermaid
flowchart LR
  subgraph Lab["Bayview lab (VMware / Docker Desktop)"]
    DC01["DC01<br/>DNS · LDAPS"]
    FW01["FW01 OPNsense<br/>VPN · web UI"]
    OST["osTicket"]
    SNIPE["Snipe-IT"]
  end

  subgraph App["Bayview Status"]
    W["Worker<br/>scheduler + check drivers<br/>state machine + incidents"]
    DB[("PostgreSQL 17")]
    API["API (Fastify)<br/>REST + SSE<br/>serves web build"]
    WEB["Web (React)<br/>/ status page<br/>/admin staff app"]
  end

  DISCORD["Discord webhook"]

  W -- "checks" --> DC01 & FW01 & OST & SNIPE
  W -- "results, status, incidents<br/>+ NOTIFY" --> DB
  DB -- "LISTEN events" --> API
  API <--> DB
  API -- "SSE (staff)<br/>JSON (public)" --> WEB
  W -- "alerts" --> DISCORD
  API -- "alerts on human updates" --> DISCORD
```

**Flow of one check:**
1. The worker's scheduler sees that monitor M is due and runs its driver (HTTP/TCP/DNS/LDAP/Ping/Simulated) under the concurrency limit and timeout.
2. The result is saved as a `CheckResult`. The pure state machine (`packages/core`) decides whether M's status changes.
3. If M's status changes, the worker writes a `StatusEvent`, recomputes the service status, and calls the incident service (open / attach / recover).
4. The worker sends `NOTIFY bayview_events '{"type":"check.result","monitorId":...}'` (plus `monitor.status` or `incident.changed` when relevant).
5. The API is listening on `bayview_events` and forwards events to connected staff browsers over SSE. TanStack Query refetches the affected data.
6. The incident service sends Discord notifications through the notifier (failures logged, one retry).

**Why this shape:**
- **Separate worker process:** a slow or hung check can never block API requests, and "API vs background worker" is a pattern developer interviewers recognize.
- **Postgres as the only infrastructure:** LISTEN/NOTIFY replaces Redis or a queue. That means fewer containers, less RAM and less disk, which matters on a 16 GB laptop running VMs.
- **Pure domain logic in `packages/core`:** the state machine, incident rules and uptime maths have no I/O, so they're easy to unit test and easy to explain.
- **SSE instead of WebSockets:** updates only go server → browser, SSE reconnects by itself, and it works with plain HTTP and cookies.

---

## 2. Stack and rationale

| Layer | Choice | Why |
|---|---|---|
| Runtime | **Node.js 24 LTS**, TypeScript (strict) | One language across API, worker and web; LTS for stability; matches your profile. |
| Monorepo | **npm workspaces** | Built into npm; no extra tool (pnpm/Turborepo) to learn or install on Windows. |
| API | **Fastify 5** + `@fastify/cookie`, `@fastify/helmet`, `@fastify/rate-limit`, `@fastify/static` | Fast, typed, built-in schema hooks; a lighter, more modern alternative to Express. |
| Validation | **Zod** (shared package) | One schema used by both the form and the API; type inference. |
| Database | **PostgreSQL 17** (Docker) | JSONB for check config/details, LISTEN/NOTIFY, a solid date/time type. |
| ORM | **Prisma** + `pg` for LISTEN/NOTIFY | Clear schema and migrations, widely listed in job ads. Prisma can't LISTEN, so one raw `pg` client does that. |
| Passwords | **argon2** (argon2id) | Current recommendation over bcrypt. |
| Encryption | Node `crypto` AES-256-GCM | No dependency; authenticated encryption. |
| Check drivers | `undici` (HTTP), `net` (TCP), `dns.promises.Resolver` (DNS), **ldapts** (LDAP), **ping** npm package (ICMP, Windows + Linux) | Standard library where possible. |
| Concurrency | **p-limit** | Simple concurrency limit; no job queue needed at this size. |
| Web | **React 19 + Vite**, **React Router**, **TanStack Query**, **Tailwind CSS 4**, **Recharts**, **lucide-react** icons | Mainstream, well documented, fast dev server. Query handles caching and refetch when SSE events arrive. |
| Logging | **pino** (Fastify's logger) | Structured JSON logs; redaction of secret fields. |
| Tests | **Vitest** (unit + integration against Postgres), **Playwright** (end to end) | Fast; Vitest matches Vite; Playwright is the current standard. |
| Lint/format | ESLint (typescript-eslint) + Prettier | Standard. |
| CI | **GitHub Actions** | Free for public repos; Postgres service container. |
| Containers | Docker Compose: `db`, `app` (API + built web), `worker` | Demo mode in one command. |
| Cross-platform scripts | `cross-env`, `concurrently`, Node-based helper scripts (`scripts/*.mjs`) | Works in PowerShell; no bash. |

---

## 3. Folder structure

```
bayview-status/
├─ apps/
│  ├─ api/                    Fastify server
│  │  ├─ src/
│  │  │  ├─ server.ts         build app, register plugins, serve web build
│  │  │  ├─ plugins/          auth (session), csrf, rbac, sse, error handler
│  │  │  ├─ routes/
│  │  │  │  ├─ public/        status.ts, incidents.ts       (no auth, filtered data)
│  │  │  │  └─ staff/         auth, monitors, services, incidents, users,
│  │  │  │                    notifications, audit, events (SSE), demo
│  │  │  └─ lib/              events listener (pg LISTEN), audit helper
│  │  └─ test/
│  ├─ worker/
│  │  ├─ src/
│  │  │  ├─ index.ts          start scheduler, heartbeat, retention job
│  │  │  ├─ scheduler.ts      due-time tracking, jitter, p-limit, config reload
│  │  │  ├─ runCheck.ts       driver → save → state machine → incidents → notify
│  │  │  └─ jobs/retention.ts rollup + purge
│  │  └─ test/
│  └─ web/
│     ├─ src/
│     │  ├─ public/           StatusPage, PublicIncidentPage
│     │  ├─ admin/            Dashboard, MonitorDetail, MonitorForm, Incidents,
│     │  │                    IncidentDetail, Services, Users, Notifications,
│     │  │                    AuditLog, DemoControls, SignIn
│     │  ├─ components/       StatusBadge, UptimeBar, Sparkline, Timeline, ...
│     │  ├─ hooks/            useEvents (SSE → query invalidation), useSession
│     │  └─ lib/              api client (adds CSRF header), formatters (America/Toronto)
│     └─ index.html
├─ packages/
│  ├─ core/                   pure domain logic + drivers + notifier + incident service
│  │  ├─ src/
│  │  │  ├─ status/           stateMachine.ts, serviceStatus.ts
│  │  │  ├─ incidents/        incidentService.ts (uses db)
│  │  │  ├─ uptime/           uptime.ts (rollup maths)
│  │  │  ├─ drivers/          http.ts, tcp.ts, dns.ts, ldap.ts, ping.ts, simulated.ts, index.ts
│  │  │  ├─ notify/           discord.ts, notifier.ts
│  │  │  └─ crypto/           secrets.ts (AES-256-GCM)
│  │  └─ test/
│  ├─ db/                     prisma/schema.prisma, migrations, client, seed.ts, seed-demo.ts
│  └─ shared/                 Zod schemas, DTO types, enums (used by web too)
├─ e2e/                       Playwright tests + config
├─ docker/                    app.Dockerfile, worker.Dockerfile
├─ docs/
│  ├─ PRD.md · PLAN.md · DESIGN-PROMPT.md   kickoff docs
│  ├─ architecture.md
│  ├─ drills/                 DRILL-01 … DRILL-05 write-ups
│  ├─ notes/                  your per-phase "how it works" notes
│  ├─ screenshots/
│  └─ .kickoff-decisions.md
├─ scripts/                   setup-env.mjs, spike-reachability.mjs
├─ .github/workflows/ci.yml
├─ docker-compose.yml
├─ .env.example
├─ README.md
└─ package.json               workspaces + root scripts
```

---

## 4. Build phases

### Phase 0: Spike and scaffold (about 1 day)
**Goal:** prove the risky network assumption, then have an empty monorepo that installs, lints and runs.

Tasks
- [x] Create the GitHub repo `bayview-status` (public, MIT). Commit the four kickoff docs and `docs/.kickoff-decisions.md`.
- [x] Scaffold npm workspaces (`apps/api`, `apps/worker`, `apps/web`, `packages/core`, `packages/db`, `packages/shared`) with a shared `tsconfig.base.json`, ESLint, Prettier and Vitest.
- [x] `docker-compose.yml` with the `db` service (Postgres 17, host port 5433, named volume).
- [x] `scripts/setup-env.mjs`: copies `.env.example` to `.env` and fills `SESSION_SECRET` and `APP_ENCRYPTION_KEY` with random values.
- [x] **Reachability spike** (`scripts/spike-reachability.mjs`): from Windows *and* from a throwaway Node container, try TCP 636 and 53 on DC01, HTTP on osTicket and Snipe-IT, and HTTPS on FW01's LAN address. Record the results in `docs/notes/phase-0.md`. If containers can't reach the lab, nothing changes: lab mode runs natively (already the plan). *(15 Dec 2026: lab was powered off, so the result is inconclusive; re-run `npm run spike` and `npm run spike:docker` before Phase 6.)*
- [x] Minimal "hello" in api (`GET /api/health`), worker (logs "started") and web (Vite page). `npm run dev` starts all three with `concurrently`.
- [x] GitHub Actions `ci.yml`: install, lint, typecheck, test.

Delivers: setup for all stories.

Done when
- [x] `npm install`, then `npm run setup:env`, then `npm run db:up`, then `npm run dev` work in PowerShell from a fresh clone.
- [x] CI is green on GitHub.
- [x] The spike results are written down (see `docs/notes/phase-0.md`; re-run with the lab up before Phase 6).

---

### Phase 1: Data model, auth and audit (about 1.5 days)
**Goal:** the full Prisma schema, sign-in with roles, and an audit trail.

Tasks
- [x] Write `schema.prisma` for every entity in PRD §7; first migration.
- [x] `packages/db/seed.ts`: admin user from `ADMIN_EMAIL` / `ADMIN_PASSWORD`, and the Bayview service groups and services. *(Lives in `packages/db/src/seed.ts`; idempotent, never resets an existing password.)*
- [x] Auth plugin: argon2id verify, session row + cookie, 8 h inactivity expiry, sign out, `requireRole('ADMIN')`.
- [x] CSRF guard: reject staff POST/PUT/PATCH/DELETE without the `X-Requested-With: bayview-status` header.
- [x] Rate limit on `POST /api/auth/sign-in` (5/min/IP). *(Counts every attempt, not only failed ones.)*
- [x] Users API (list, create, enable/disable, reset password). Audit helper writes `AuditLog` rows. Audit API (filter + paginate).
- [x] Web: sign-in page, protected `/admin` layout with nav, Users page, Audit log page.
- [x] Tests: auth flow (good/bad password, disabled user, expiry), RBAC (technician gets 403 on admin routes), CSRF guard.

Delivers: **US-01, US-02, US-19**

Done when
- [x] You can sign in as the seeded admin, create a technician, sign in as them, and get blocked from Users. *(15 Dec 2026: verified over HTTP through the Vite proxy and in the API tests; browser click-through to be confirmed by Eric.)*
- [x] Every action appears in the audit log.
- [x] Tests pass in CI (CI uses a Postgres service container).

---

### Phase 2: Check engine (about 2.5 days)
**Goal:** the worker runs real checks on a schedule and updates monitor status correctly.

Tasks
- [x] `packages/core/drivers`: HTTP, TCP, DNS, LDAP, Ping and Simulated, all with the same signature `run(config, secret, timeoutMs) → { ok, latencyMs, message, details }`. HTTPS/LDAPS record cert `validTo` in `details`. Support a CA cert and a TLS servername override.
- [x] `packages/core/crypto/secrets.ts`: encrypt/decrypt with AES-256-GCM (random 12-byte IV stored with the ciphertext).
- [x] `packages/core/status/stateMachine.ts`: pure function `(monitor, result) → { nextStatus, counters, changed }`. `serviceStatus.ts`: worst-of rule.
- [x] Worker scheduler: loads enabled monitors, next-due times with ±10% jitter, p-limit, timeout wrapper, reloads config every 10 s, heartbeat to `AppSetting` every 30 s.
- [x] `runCheck.ts`: save `CheckResult`, apply state machine, write `StatusEvent`, NOTIFY events.
- [x] CLI `npm run check:once -- --monitor <id>` for debugging a single check.
- [x] Tests: state machine table tests (every transition in PRD §4), each driver against local fakes (an HTTP server, a TCP listener, a DNS stub via a mock resolver, an LDAP mock), the timeout path, and a driver throwing an error. *(The LDAP mock is a tiny in-process LDAP responder, so the real ldapts client is exercised.)*

Delivers: **US-08**

Done when
- [x] With 3 monitors inserted by seed (the app's own Postgres TCP, `https://example.com`, and a bad port), the worker logs results every interval and statuses settle to UP/UP/DOWN. *(`npm run db:seed:checks`, which also adds the test target; verified 15 Dec 2026.)*
- [x] Unplugging a target (e.g. `docker stop` a test container) changes UP → DOWN after 2 failures, and back after 2 successes. *(Done with `npm run target`, a Node HTTP server, instead of a Docker container.)*
- [x] `packages/core` coverage is at least 80%. *(96% of statements; CI enforces 80% with `npm run test:coverage`.)*

---

### Phase 3: Staff app: services, monitors and live dashboard (about 2 days)
**Goal:** an admin can configure everything in the UI and watch it update live.

Tasks
- [x] Services and groups API + page (CRUD, reorder, public flag, delete guard). *(Reorder with move up/down buttons instead of drag.)*
- [x] Monitors API: CRUD with the shared Zod schemas, secrets handled write-only, pause/resume, delete with name confirmation, and `POST /api/monitors/test` ("Test now").
- [x] SSE endpoint `GET /api/events` (staff only): API holds a `pg` LISTEN client and fans events out to connections; keep-alive ping every 25 s; auto reconnect.
- [x] Web `useEvents` hook: EventSource → invalidate TanStack Query keys. *(Batched every 500 ms; refetches everything after a reconnect.)*
- [x] Dashboard page: grouped monitor rows (status badge, last check, latency, 24 h uptime, sparkline), "Checker offline" banner, empty states. *(Pinning unacknowledged incidents comes with Phase 4.)*
- [x] Monitor form: type picker that shows the fields for that type, inline errors, the "Test now" result panel.
- [x] Monitor detail: latency chart (24 h / 7 d), uptime 24 h/7 d/30 d, last 50 results, status-change markers, cert-expiry badge.
- [x] Tests: API validation (one invalid case per type), secret never present in GET responses, SSE delivers an event after NOTIFY.

Delivers: **US-03, US-04, US-05, US-06, US-07, US-18**

Done when
- [x] You can create a DNS monitor pointed at a public resolver (e.g. `1.1.1.1`), test it, save it, and watch the dashboard update without refreshing. *(15 Dec 2026: verified over HTTP through the Vite proxy, including the SSE events; browser click-through to be confirmed by Eric.)*
- [x] Stopping the worker shows "Checker offline" within about 2 minutes. *(The API reports offline 2 min after the last heartbeat; the dashboard polls every 30 s, so up to about 2.5 min.)*

---

### Phase 4: Incidents and Discord alerts (about 2 days)
**Goal:** the core workflow, from outage to resolved incident with alerts.

Tasks
- [x] `incidentService.ts` (core): open auto-incident (impact rule, system updates), attach to an existing open incident, recovery → MONITORING, re-failure → INVESTIGATING, manual create, acknowledge, post update, resolve (root cause ≥ 20 chars), MTTA/MTTR helpers. *(Split in two: the pure rules are in `packages/core/src/incidents/incidentRules.ts`; the database side is `packages/db/src/incidents/incidentService.ts`, because `db` already depends on `core` and core stays pure.)*
- [x] Wire it into the worker's `runCheck` on service status change.
- [x] Notification channels API + Settings page (Discord webhook encrypted at rest; "Send test message"). Notifier: Discord embed (colour + status + link), `NotificationLog`, one retry after 30 s. *(The page is Admin → Notifications. Webhook URLs must be on discord.com.)*
- [x] Incidents API + pages: list (open first, unacknowledged highlighted), detail (timeline with public/internal labels, ack button, update form with status + visibility, resolve dialog), new manual incident. *(Services are picked with checkboxes; a manual incident always starts as Investigating.)*
- [x] Pin unacknowledged incidents on the dashboard.
- [x] Tests: incident rules (open / no duplicate / attach / recover / re-fail / resolve validation), the notifier sending the correct payload (mock fetch), the notifier failing without throwing.

Delivers: **US-09, US-10, US-11, US-12, US-13, US-14, US-15**

Done when
- [x] Stopping a target opens an incident, a Discord message arrives, you acknowledge and post an update, the target comes back, the incident moves to Monitoring, and you resolve it with a root cause. The whole timeline is visible on the incident page. *(15 Dec 2026: verified over HTTP against a throwaway database, with a local stand-in for the Discord webhook. Real Discord and a browser click-through are still to be confirmed by Eric.)*

---

### Phase 5: Public status page and retention (about 1.5 days)
**Goal:** what Bayview staff see, plus keeping the disk in check.

Tasks
- [x] Public API (`/api/public/status`, `/api/public/incidents/:id`) with separate DTOs that contain no hosts, IPs, monitor names or raw errors. Add a test that fails if any of those fields appear. *(Strict Zod schemas in `packages/shared/src/publicStatus.ts`; the API parses its own response with them. The leak test seeds a host, IP, monitor name, error, internal update, root cause and hidden service, and searches every response for them.)*
- [x] Retention job in the worker (runs at 02:00 local and on startup if missed): rollup into `DailyUptime`, purge raw results older than `RETENTION_DAYS`. *(Days are calendar days in `TZ`, America/Toronto, for both the rollups and the bars; the staff 30-day uptime moved to the same days. `npm run retention:once` runs it by hand.)*
- [x] Uptime maths for the 90-day bars and 30-day % (core, unit tested: no-data days, paused periods excluded).
- [x] Status page: overall banner, groups → services with status and the 90-day bar (accessible tooltip), active incidents, past 14 days, "Last updated", 30 s polling, responsive down to 360 px. *(On a phone the bar shows the last 30 days with the 30-day %, as in the design. No theme toggle: light/dark follows the system, like the staff app.)*
- [x] Public incident page.

Delivers: **US-16, US-17, US-20**

Done when
- [x] Opening `/` in a private window (signed out) shows the status page; simulating an outage shows it there within 30 s; nothing internal appears. *(15 Dec 2026: verified signed out with headless Edge against a throwaway database with an open incident and a DOWN service, at desktop width and at 360 px. The page reads the same tables the worker writes and polls every 30 s; the "Simulate outage" button arrives in Phase 6. Browser click-through to be confirmed by Eric.)*
- [x] The retention job runs and its effect is visible in the DB (raw rows older than the cut-off gone, rollups present). *(15 Dec 2026: `npm run retention:once` on a throwaway database rolled up 10 monitor-days and purged the 300 rows older than Dec 1.)*

---

### Phase 6: Demo mode and lab hookup (about 1.5 days)
**Goal:** reviewers can run it in one command; your real lab is monitored.

Tasks
- [x] `seed-demo.ts`: Bayview groups/services, simulated monitors named like the lab, 90 days of `DailyUptime` with a few realistic dips, 3 past incidents with full timelines, demo admin + technician, plus 2 real checks (the app's own Postgres TCP and web HTTP). *(Runs once, and only with `DEMO_MODE=true`. The history is planned by a pure function that uses the real incident rules, so seeded timelines read like live ones. The real checks sit under the hidden Internal service.)*
- [x] Demo controls page (Admin, only when `DEMO_MODE=true`): "Simulate outage" / "End outage" per service; "Demo mode" banner; demo credentials on the sign-in page. *(Outside demo mode the `/api/demo` routes don't exist. `GET /api/public/config` tells the web app.)*
- [x] Dockerfiles (multi-stage, non-root user) and compose `app` profile: `db`, `app` (API + web build on :3000), `worker`. `npm run demo` = build + up + migrate + demo seed. *(One `docker/Dockerfile` with `setup`, `app` and `worker` targets; a one-shot `setup` service migrates and seeds. The demo runs as its own compose project, `bayview-demo`, with its own database on port 5434. `npm run build` / `npm start` also work natively.)*
- [x] **Lab mode:** run natively on Windows. Add the real monitors through the UI:
  - DNS: `dc01.bayview.internal` A record via `<DC01_IP>`
  - LDAPS: `ldaps://dc01.bayview.internal:636` bind with a **new read-only service account** `svc-status` (don't reuse `svc-opnsense`), lab root CA uploaded
  - HTTP: osTicket and Snipe-IT URLs (keyword check on the login page)
  - Ping FW01 WAN `192.0.2.10` + HTTPS OPNsense web UI on `10.10.10.3` (+ TCP 1194 if OpenVPN uses TCP)

  *(16 Dec 2026: six monitors, all added with `docs/lab-mode.md`. AD domain `bayview.internal`; OpenVPN is UDP, so no TCP 1194 check. Two fixes on the way: Snipe-IT is branded, so its keyword is the site name "Bayview Assets", and the WAN ping needed an ICMP pass rule on OPNsense.)*
- [x] Discord: create a free server with an `#it-alerts` channel and a webhook. *(16 Dec 2026: a free server with `#it-alerts`, webhook saved in Admin → Notifications; the test message arrived. Real incident alerts are exercised in the drills.)*

Delivers: **US-21** (and exercises every earlier story against real systems)

Done when
- [x] On a second machine or after `docker system prune` of this project, `git clone` + `npm run demo` gives a working app at `http://localhost:3000` in under 5 minutes. *(15 Dec 2026: a fresh `git clone` with no `npm install` and no `.env` came up with all monitors UP; a `--no-cache` image build took 141 s plus 41 s to healthy. Base image downloads come on top on a machine that has never pulled them.)*
- [x] All lab monitors are green with the VMs running. *(16 Dec 2026, app running natively on Windows. The Phase 2 test monitors that are meant to fail ("Closed port", "Test target") aren't lab monitors; `docs/lab-mode.md` step 1.4 says to delete them.)*

---

### Phase 7: Outage drills, end-to-end tests and polish (about 2 days)
**Goal:** prove it works, and produce the IT evidence and the README visuals.

Tasks
- [x] Run and write up 5 drills in `docs/drills/` (symptom → detection time → alert → triage → root cause → fix → MTTA/MTTR → prevention), with screenshots:
  - **DRILL-01** Stop the DNS Server service on DC01
  - **DRILL-02** Stop the osTicket container
  - **DRILL-03** Disable the OpenVPN server on FW01
  - **DRILL-04** LDAPS check fails: `svc-status` password expired/changed (or wrong CA), with the difference between a TLS failure and a bind failure shown in the check details
  - **DRILL-05** Power off DC01: several services go down at once. Document the "alert storm" and why correlation is the first v2 feature.

  *(16 Dec 2026: scope cut to three. DRILL-01, 02 and 05 were run and written up with screenshots and MTTA/MTTR; DRILL-03 and 04 are kept as procedures with expected results, not run. DRILL-05 was chosen over 04 because the README's case for correlation depends on it.)*
- [x] Playwright end-to-end tests (against demo mode): sign in → simulate outage → incident appears → acknowledge → update → end outage → resolve → status page shows resolved; technician blocked from Users; status page contains no internal hostnames. *(`e2e/`: sessions are saved once per role in global setup because sign-in is rate-limited; the hostname check also covers the public API and every public incident.)*
- [x] Add Playwright to CI (Docker Compose up in CI). *(The `e2e` job runs `npm run demo`, then the suite; the report is uploaded when it fails.)*
- [x] Accessibility pass: keyboard-only run-through, axe check in Playwright, colour-contrast check, reduced motion. *(axe WCAG 2.1 AA in light and dark on every screen, contrast included; the keyboard paths and reduced motion are automated tests rather than a manual run-through. Three axe findings fixed.)*
- [x] Security pass: secrets never in logs (check pino redaction), headers present, rate limit works, dependencies audited (`npm audit`). *(`docs/security-review.md`: marker secrets sent through the running demo never reached its logs; 0 audit findings.)*
- [x] README: screenshots, GIF of the outage → recovery flow, architecture diagram, drill links, "Built with Claude Code" note. `docs/architecture.md`. *(Screenshots and GIF come from `npm run capture -w @bayview/e2e`. The drill links point to the three write-ups and the two procedures.)*

Delivers: verification of all stories; portfolio evidence.

Done when
- [x] CI is fully green, including end-to-end tests. *(16 Dec 2026: lint, typecheck, 628 unit and database tests, and the 19 Playwright tests against the Docker demo.)*
- [x] 5 drill write-ups are pushed. *(Three, by decision on 16 Dec 2026: DRILL-01, 02 and 05. See the note under the drills task.)*
- [x] The README stands on its own for someone who never runs the app. *(Screenshots, the outage GIF, a diagram, the architecture doc, three drill write-ups and the security review.)*

---

## 5. Story coverage check

| Story | Phase | | Story | Phase |
|---|---|---|---|---|
| US-01 Sign in | 1 | | US-12 Post updates | 4 |
| US-02 Manage users | 1 | | US-13 Recovery | 4 |
| US-03 Create/edit monitor | 3 | | US-14 Resolve with root cause | 4 |
| US-04 Test now | 3 | | US-15 Manual incident | 4 |
| US-05 Live dashboard | 3 | | US-16 Public status page | 5 |
| US-06 Monitor detail | 3 | | US-17 Public incident page | 5 |
| US-07 Pause/resume/delete | 3 | | US-18 Services and groups | 3 |
| US-08 Scheduled checks | 2 | | US-19 Audit log | 1 |
| US-09 Automatic incident | 4 | | US-20 Retention | 5 |
| US-10 Discord alerts | 4 | | US-21 Demo mode | 6 |
| US-11 Acknowledge | 4 | | | |

---

## 6. Claude Code kickoff prompt (paste at the start of Phase 0)

```
You're helping me build Bayview Status. Read docs/PRD.md, docs/PLAN.md, README.md and
docs/.kickoff-decisions.md first; they are the source of truth. Don't add features
outside the MVP list in PRD §6.

Environment: native Windows 11, PowerShell, Node.js 24 LTS, Docker Desktop. No WSL,
no bash-only scripts; use cross-env and Node scripts.

Conventions:
- TypeScript strict everywhere; no `any` without a comment explaining why.
- Shared Zod schemas in packages/shared; validate every API input.
- Domain logic in packages/core stays pure and unit-tested.
- Never log or return secrets; use the secrets helper for anything sensitive.
- Small commits with conventional-commit messages.

Work on Phase 0 only. Before writing code, list the files you'll create and wait
for my OK. After each task, tell me how to run and verify it. At the end of the
phase, explain how the pieces fit together so I can write docs/notes/phase-0.md
in my own words.
```
