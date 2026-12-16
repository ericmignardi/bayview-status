# Bayview Status

**Service uptime monitoring, incident response and a public status page for a small manufacturer's IT environment.**

Bayview Status watches the core services of a lab environment for *Bayview Precision Fabrication*, a fictional Hamilton, ON manufacturer: DNS and LDAPS on the domain controller, the osTicket help desk, Snipe-IT and the OPNsense VPN firewall. When a service fails, it opens an incident, alerts IT on Discord, and gives employees a plain-language status page, so they can check before calling the help desk.

> 🛠️ Built with **Claude Code** from a PRD and phased plan I wrote, then tested against my own home lab. See [`docs/PRD.md`](docs/PRD.md) and [`docs/PLAN.md`](docs/PLAN.md).

![An outage on the Help Desk, from detection to resolution](docs/screenshots/outage-recovery.gif)

*The core workflow in demo mode: a simulated Help Desk outage is detected, acknowledged, explained to staff on the status page, recovers and is resolved with a root cause.*

| Public status page | Staff dashboard during an outage | Resolved incident and timeline |
|---|---|---|
| [![Public status page](docs/screenshots/status-page.png)](docs/screenshots/status-page.png) | [![Staff dashboard](docs/screenshots/dashboard.png)](docs/screenshots/dashboard.png) | [![Incident timeline](docs/screenshots/incident.png)](docs/screenshots/incident.png) |

---

## Features

- **Five real check types:** HTTP(S) (status code + keyword), TCP port, DNS record (against a chosen DNS server), LDAP(S) bind + search, and ICMP ping. Records TLS certificate expiry for HTTPS and LDAPS.
- **Live staff dashboard:** results stream in over Server-Sent Events, with no refresh needed. It warns you if the checker itself stops ("who monitors the monitor").
- **Incident workflow:** auto-opened after 2 consecutive failures → Discord alert → acknowledge → public/internal updates → automatic "recovered, monitoring" → resolve with a required root-cause note. Tracks MTTA and MTTR.
- **Public status page:** service groups, 90-day uptime bars and active/past incidents. It never exposes hostnames, IPs or raw errors.
- **Admin and Technician roles**, audit log of every staff action, secrets encrypted at rest (AES-256-GCM).
- **Demo mode:** one command, 90 days of realistic history and an outage simulator, so you can see the whole flow without my lab.
- **Outage drills:** three real failures caused in the lab and written up like help desk tickets, with detection time, MTTA/MTTR and prevention ([`docs/drills/`](docs/drills/)): a stopped DNS service, a stopped help desk container, and a powered-off domain controller that set off an alert storm. Two more (a disabled VPN, an LDAPS bind vs TLS failure) are written as procedures.
- **Tested end to end:** Vitest unit and database tests, plus Playwright tests of the outage workflow, roles, the public data boundary and WCAG 2.1 AA (axe, keyboard, reduced motion), run in CI against the Docker demo.

## Architecture

```mermaid
flowchart LR
  LAB["Lab: DC01 · FW01<br/>osTicket · Snipe-IT"]
  W["Worker<br/>checks · state machine<br/>incident rules"]
  DB[("PostgreSQL")]
  API["API (Fastify)<br/>REST · SSE"]
  WEB["Web (React)<br/>/ and /admin"]
  DISCORD["Discord"]
  W -- checks --> LAB
  W -- "results + NOTIFY" --> DB
  DB -- LISTEN --> API
  API -- "SSE / JSON" --> WEB
  W -- alerts --> DISCORD
```

Two processes and one database: the worker runs the checks and the incident rules; Postgres stores everything and carries events to the API over LISTEN/NOTIFY; the API streams them to staff browsers. Full diagrams and the reasons behind each choice: [`docs/architecture.md`](docs/architecture.md) and [`docs/PLAN.md` §1](docs/PLAN.md). behind each choice: [`docs/architecture.md`](docs/architecture.md) and [`docs/PLAN.md` §1](docs/PLAN.md).

## Stack

TypeScript · Node.js 24 LTS · Fastify · PostgreSQL 17 · Prisma · React + Vite · TanStack Query · Tailwind CSS · Recharts · Zod · Vitest · Playwright · Docker Compose · GitHub Actions

---

## Quick start: demo mode (Docker)

Requires **Docker Desktop** (running) and **Node.js 24 LTS**. No `npm install` needed: everything is built inside Docker.

```powershell
git clone https://github.com/ericmignardi/bayview-status.git
cd bayview-status
npm run demo           # creates .env with random secrets if needed, builds and starts
                       # db + app + worker, migrates and seeds the demo data
```

The first run takes about 3–4 minutes (mostly the image build); later runs start in under a minute.

Open **http://localhost:3000** for the public status page and **http://localhost:3000/admin** for the staff app. The demo credentials are shown on the sign-in page.

**Try the core workflow (about 3 minutes):** sign in as the admin → **Demo controls** → *Simulate outage* on "Help Desk" → watch the dashboard turn red and the incident open → acknowledge and post an update → check the public status page → *End outage* → resolve the incident with a root cause.

Stop it with `npm run demo:down` (add `-- -v` to also delete the demo database volume).

Demo mode runs as its own Docker Compose project, `bayview-demo`, with its own database volume (on host port 5434), so it never touches the development or lab database. Its containers always run with `DEMO_MODE=true`; the demo seed refuses to run anywhere else, so the published demo passwords can't end up in a real database.

## Local development (Windows, PowerShell)

```powershell
npm install
npm run setup:env
npm run db:up          # Postgres in Docker on localhost:5433
npm run db:migrate
npm run db:seed        # admin user from ADMIN_EMAIL / ADMIN_PASSWORD + Bayview services
npm run dev            # API :4000, worker, web :5173 (proxied to the API)
```

Open **http://localhost:5173**.

### Lab mode
Run with `npm run dev` (or `npm run build` then `npm start`, which serves the web app from the API on `API_PORT`) natively on Windows, so the worker reaches the VMware lab network through the host. Add the lab monitors in **Admin → Monitors**. For LDAPS, upload the lab's root CA certificate and use a dedicated read-only service account. The step-by-step setup, with every monitor's settings, is in [`docs/lab-mode.md`](docs/lab-mode.md).

---

## Environment variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `DATABASE_URL` | ✅ | `postgresql://bayview:bayview@localhost:5433/bayview_status` | Postgres connection |
| `SESSION_SECRET` | ✅ | generated by `setup:env` | Signs session cookies |
| `APP_ENCRYPTION_KEY` | ✅ | generated by `setup:env` | 32-byte base64 key for encrypting secrets (keep it safe: losing it makes saved secrets unreadable) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | ✅ (seed) | – | First admin account created by `db:seed` |
| `DEMO_MODE` | | `false` | Enables simulated monitors, demo controls and demo credentials |
| `DB_PORT` | | `5433` | Host port for the Docker Postgres (`npm run demo` uses 5434 for its own database) |
| `DEMO_SELF_URL` | | `http://localhost:3000/` | The app's web UI as the worker sees it, for the demo's real HTTP check (Docker sets `http://app:3000/`) |
| `PUBLIC_BASE_URL` | | `http://localhost:3000` | Used for links in Discord alerts |
| `API_HOST` | | `127.0.0.1` (dev) / `0.0.0.0` (Docker) | Address the API listens on |
| `API_PORT` | | `4000` (dev) / `3000` (Docker) | API port |
| `WORKER_CONCURRENCY` | | `10` | Max checks running at once |
| `RETENTION_DAYS` | | `14` | Days of raw check results kept before rollup and purge |
| `LOG_LEVEL` | | `info` | pino log level |
| `TZ` | | `America/Toronto` | Bayview's time zone: the calendar days on the uptime bars and the 02:00 retention run |
| `TEST_DATABASE_URL` | | `postgresql://bayview:bayview@localhost:5433/bayview_status_test` | Separate database for `npm test`; created and migrated automatically |

## Scripts

| Script | What it does |
|---|---|
| `npm run setup:env` | Create `.env` from `.env.example` with random secrets |
| `npm run dev` | Run API, worker and web in watch mode |
| `npm run build` / `npm start` | Build the web app and bundle the API and worker / run them natively (the API serves the web app) |
| `npm run db:up` / `db:down` | Start/stop Postgres in Docker |
| `npm run db:migrate` | Apply Prisma migrations (dev; `-- --name x` creates a new one) |
| `npm run db:generate` | Regenerate the Prisma client (runs automatically after `npm install`) |
| `npm run db:seed` / `db:seed:demo` | Seed admin + services / seed demo data (once; only with `DEMO_MODE=true`) |
| `npm run db:seed:checks` | Add self-check monitors under a hidden "Internal" service (app database, example.com, a closed port, the test target) |
| `npm run target` | Tiny HTTP server on 127.0.0.1:8089; stop and start it to watch a monitor go DOWN and UP |
| `npm run demo` / `demo:down` | Full Docker demo up / down |
| `npm run check:once -- --monitor <id>` | Run one check and print the result (debugging; stores nothing) |
| `npm run retention:once` | Run the retention job now (roll up and purge old results); the worker runs it by itself at 02:00 |
| `npm run lint` / `typecheck` | ESLint / TypeScript |
| `npm test` | Unit + integration tests (Vitest; `*.db.test.ts` files need `db:up` and use their own test database) |
| `npm run test:coverage` | Tests plus coverage of `packages/core` (fails below 80%) |
| `npm run test:e2e` | Playwright end-to-end tests against demo mode (start it first with `npm run demo`) |
| `npm run capture -w @bayview/e2e` | Regenerate the README screenshots and GIF from a running demo |

## Project structure

```
apps/api        Fastify API, SSE, serves the web build
apps/worker     Scheduler, check runner, retention job
apps/web        React app: public status page (/) and staff app (/admin)
packages/core   State machine, incident rules, uptime maths, check drivers, notifier, crypto
packages/db     Prisma schema, migrations, seeds
packages/shared Zod schemas and types shared by API and web
e2e/            Playwright tests
docs/           Architecture, lab mode, outage drills, security review, screenshots, build notes
```

## Security notes

- Passwords are hashed with argon2id. Sessions use httpOnly, SameSite=Lax cookies, and state-changing requests need a CSRF guard header.
- LDAP bind passwords and Discord webhook URLs are encrypted at rest with AES-256-GCM. They are never returned to the browser or written to logs.
- Public endpoints use separate response shapes that leave out every internal detail (hosts, IPs, monitor names, error messages).
- Lab checks use a dedicated, read-only AD service account.
- The Phase 7 security review (log redaction, headers, rate limit, `npm audit`) is in [`docs/security-review.md`](docs/security-review.md).

## What I'd build next

Correlating several failing services into one incident (see DRILL-05), scheduled maintenance windows, an osTicket ticket for each incident, and AD sign-in for IT staff. The full list is in [`docs/PRD.md` §6](docs/PRD.md).

## License

MIT
