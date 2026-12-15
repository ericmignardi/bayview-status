# Architecture

How Bayview Status is put together, and why. [`PLAN.md`](PLAN.md) §1–2 hold the plan
these choices came from. The build notes in [`notes/`](notes/) cover each part in more detail.

## The big picture

```mermaid
flowchart LR
  subgraph Lab["Bayview lab (VMware / Docker Desktop)"]
    DC01["DC01<br/>DNS · LDAPS"]
    FW01["FW01 OPNsense<br/>VPN · web UI"]
    OST["osTicket"]
    SNIPE["Snipe-IT"]
  end

  subgraph App["Bayview Status"]
    W["Worker<br/>scheduler · check drivers<br/>state machine · incident rules<br/>retention · heartbeat"]
    DB[("PostgreSQL 17")]
    API["API (Fastify)<br/>REST · SSE<br/>serves the web build"]
    WEB["Web (React)<br/>/ status page<br/>/admin staff app"]
  end

  DISCORD["Discord webhook"]

  W -- "checks" --> DC01 & FW01 & OST & SNIPE
  W -- "results, status, incidents<br/>+ NOTIFY bayview_events" --> DB
  DB -- "LISTEN" --> API
  API <--> DB
  API -- "SSE (staff)<br/>JSON (public)" --> WEB
  W -- "alerts" --> DISCORD
  API -- "alerts on human updates" --> DISCORD
```

There are two processes, the **worker** and the **API**, and one database. Nothing else:
no Redis, no queue, no separate web server. Postgres stores everything and carries the
events between the processes.

## Code layout

| Package | Role | Rule |
|---|---|---|
| `packages/core` | State machine, incident rules, uptime maths, service status, check drivers, Discord notifier, crypto, log redaction | Domain logic is pure: no database, no clock, no I/O. Covered by unit tests (over 95% coverage). |
| `packages/shared` | Zod schemas and types for every API request and response | The form and the API validate with the same schema. |
| `packages/db` | Prisma schema, migrations, seeds, and the database side of each rule (open incident, write rollups…) | Carries out the plans that `core` returns, inside one transaction. |
| `apps/worker` | Scheduler, check runner, retention job, heartbeat | Never serves HTTP. |
| `apps/api` | REST, SSE, sessions, audit log; serves the built web app | Never runs checks. |
| `apps/web` | React app: public status page at `/`, staff app at `/admin` | Talks to the API only. |

## One check, end to end

```mermaid
sequenceDiagram
  participant S as Scheduler (worker)
  participant D as Driver (core)
  participant SM as State machine (core)
  participant DB as Postgres
  participant API as API
  participant B as Staff browser
  participant DC as Discord

  S->>D: monitor due → run (concurrency limit + timeout)
  D-->>S: ok / fail, latency, details
  S->>DB: save CheckResult
  S->>SM: previous status + streaks + result
  SM-->>S: new status? (DOWN after 2 fails, UP after 2 passes)
  alt status changed
    S->>DB: StatusEvent, service status, incident plan (one transaction)
    S->>DC: incident opened / monitoring
  end
  S->>DB: NOTIFY bayview_events
  DB-->>API: event
  API-->>B: SSE event
  B->>API: TanStack Query refetches what changed
```

The browser never gets data through the event itself. An event only says "monitor M
changed", and the page fetches the new state through the normal API, with the same
validation and role checks as any other request. If the API's LISTEN connection drops, it
reconnects with backoff and tells every browser to refetch everything (`resync`).

## Incidents

```mermaid
stateDiagram-v2
  [*] --> INVESTIGATING: monitor DOWN (AUTO) or staff (MANUAL)
  INVESTIGATING --> IDENTIFIED: staff update
  INVESTIGATING --> MONITORING: services recovered (AUTO)
  IDENTIFIED --> MONITORING: services recovered (AUTO) or staff update
  MONITORING --> INVESTIGATING: fails again (AUTO)
  INVESTIGATING --> RESOLVED: staff, root cause required
  IDENTIFIED --> RESOLVED: staff, root cause required
  MONITORING --> RESOLVED: staff, root cause required
  RESOLVED --> [*]
```

- The rules live in `packages/core/src/incidents/incidentRules.ts` as pure functions that
  return a plan ("open an incident with this update"). `packages/db` carries the plan out.
- A second monitor failing on a service that already has an open incident adds an internal
  update instead of opening another incident.
- The system never resolves an incident. Recovery moves it to MONITORING; a person resolves
  it and has to write the root cause. That keeps a human in the loop and makes every
  incident a small post-incident review.
- MANUAL incidents (something the checks can't see, like "printers not printing") only
  change when staff change them.
- Acknowledging records MTTA. Resolving records MTTR. Both show on the incident.

## Two audiences, two API shapes

| | Staff (`/api/...`) | Public (`/api/public/...`) |
|---|---|---|
| Auth | Session cookie, Admin or Technician role | None |
| Data | Monitors, targets, errors, latency, internal notes, root causes | Service names, public descriptions, daily uptime, public updates |
| Live updates | SSE | Polling |

The public routes build their responses from separate Zod schemas, so a new internal field
can't leak by accident. The end-to-end tests also check the public pages and API for
hostnames, IPs and monitor names (`e2e/tests/status-page.spec.ts`).

## Uptime history and retention

- Raw `CheckResult` rows are kept for `RETENTION_DAYS` (default 14).
- At 02:00 Toronto time the worker rolls each finished day into one `DailyUptime` row per
  monitor, then deletes raw results older than the retention window. The job is idempotent,
  so running it twice is harmless.
- A "day" is a Toronto calendar day. The 90-day bars use rollups for past days and raw
  results for today.

## Who watches the monitor

The worker writes a heartbeat every 30 seconds. If it is more than 2 minutes old, the staff
dashboard shows "Checker offline", so a dead worker can't look like "everything is green".

## Ways to run it

| Mode | Command | What runs | Used for |
|---|---|---|---|
| Development | `npm run dev` | API :4000, worker and Vite :5173 on the host; Postgres in Docker :5433 | Building it |
| Lab | `npm run build` then `npm start` | API (serving the web build) and worker natively on Windows | Monitoring the real lab: the worker reaches the VMware networks through the host |
| Demo | `npm run demo` | Compose project `bayview-demo`: `db` (:5434), one-shot `setup` (migrate + demo seed), `app` (:3000), `worker` | Reviewers: 90 days of history and simulated outages, no lab needed |

Lab mode runs natively on purpose, so the worker uses the host's own network path to the
VMware lab and the lab DNS server. Whether containers could reach the lab too is what the
reachability spike (`npm run spike:docker`) checks; lab mode doesn't depend on it.

The Docker images are small because esbuild bundles each process into one file, and the
runtime image installs only the packages the bundles still import (`scripts/build-server.mjs`).
All three images run as a non-root user.

## Why this shape

- **Separate worker:** a slow or hung check can never block an API request.
- **Postgres as the only infrastructure:** LISTEN/NOTIFY replaces Redis or a queue. Fewer
  containers and less RAM matters on a 16 GB laptop that is also running the lab VMs.
- **Pure core:** the rules that decide what counts as an outage are the part most worth
  testing, and pure functions make that cheap.
- **SSE, not WebSockets:** updates only flow server → browser, SSE reconnects by itself, and
  it works over plain HTTP with the session cookie.
- **One port:** the API serves the built web app, so there is no CORS and the cookie works
  without extra settings.

## Known limits (v2 list)

- One incident per failing service. A domain controller outage that breaks DNS, LDAPS and
  the help desk opens several incidents at once. Correlation is the first v2 feature
  (see DRILL-05).
- No degraded state (slow but up), no maintenance windows, no email alerts.
- One worker. Several workers would need a lock per monitor.
