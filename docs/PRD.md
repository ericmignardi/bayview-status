# PRD: Bayview Status

**Service uptime monitoring, incident response and a public status page for a small manufacturer's IT environment.**

| | |
|---|---|
| Owner | Eric Mignardi |
| Status | Approved for build (Dec 2026) |
| Fictional client | Bayview Precision Fabrication (Hamilton, ON), the same company as Eric's Help Desk-in-a-Box, IT Asset Inventory and Remote-Access VPN labs |
| Built with | Claude Code (VS Code), from this PRD and `PLAN.md` |

---

## 1. Problem

Bayview's IT team usually finds out a service is down when an employee calls the help desk. Nobody can quickly answer "is it down, for whom, and since when?", and staff have no place to check before they open a ticket. This means:

- Outages are noticed late, so time to detect and time to resolve are both long.
- The help desk gets duplicate tickets for the same outage.
- There's no record of what failed, how long it lasted, or what the root cause was.

## 2. Users

| User | Description | Main jobs |
|---|---|---|
| **IT Technician** (primary) | Help desk / IT support staff. Signs in to the staff app. | See what's down right now; acknowledge and work incidents; post updates staff can read; record the root cause. |
| **IT Admin** | Senior IT or the IT lead. Everything a technician can do, plus configuration. | Configure monitors, services, notification channels and user accounts; review the audit log. |
| **Bayview staff** (secondary) | Shop floor, office and engineering employees. No sign-in. | Check whether a problem is already known before calling IT; read plain-language updates. |
| **Portfolio reviewer** (meta-user) | A hiring manager or developer looking at the repo. | Run the app with one command, see the whole workflow in a few minutes, and read clean code. |

## 3. Goals and non-goals

### Goals
1. Detect a failed service within two check intervals and alert IT on Discord.
2. Give the technician a clear incident workflow: acknowledge → update → resolve with a root cause.
3. Give staff a plain-language public status page with no internal details.
4. Track uptime (24 h / 7 d / 30 d / 90-day bars), response time, time to acknowledge (MTTA) and time to resolve (MTTR).
5. Run from a clean clone with one command in demo mode, with realistic history.
6. Demonstrate real IT checks against the Bayview lab: DNS, LDAPS, osTicket, Snipe-IT and the VPN firewall.

### Non-goals (MVP)
- Not a replacement for Uptime Kuma or PRTG. It doesn't do SNMP, agent-based server metrics (CPU/disk) or synthetic browser tests.
- No multi-tenant / multiple-company support.
- No email or SMS alerting, and no on-call schedules.
- No AD sign-in for staff (local accounts only).
- No public hosting; it runs on Eric's machine.

---

## 4. Core concepts

- **Monitor:** one technical check (e.g. "LDAPS bind on DC01"), run on an interval. Status: `PENDING`, `UP`, `DOWN` or `PAUSED`.
- **Service:** what staff understand (e.g. "Sign-in & Accounts"). It contains one or more monitors. Its status is the worst status of its active monitors: `OPERATIONAL`, `OUTAGE` or `UNKNOWN` (no data yet).
- **Service group:** heading on the status page (e.g. "Office Systems", "Remote Access").
- **Incident:** an event affecting one or more services. Status flow: `INVESTIGATING → IDENTIFIED → MONITORING → RESOLVED`. Source: `AUTO` (opened by a failing monitor) or `MANUAL` (opened by a tech).
- **Incident update:** a timestamped message, marked either **public** (shown on the status page) or **internal** (staff only).

### Status state machine (per monitor)

```
PENDING --(success x recoveryThreshold)--> UP
PENDING --(failure x failureThreshold)---> DOWN
UP      --(failure x failureThreshold)---> DOWN   => service becomes OUTAGE => open auto-incident (if none open)
DOWN    --(success x recoveryThreshold)--> UP     => if its service is fully UP: incident -> MONITORING + system update
any     --(paused by user)---------------> PAUSED (excluded from service status and uptime)
```

Defaults: `failureThreshold = 2`, `recoveryThreshold = 2`.

---

## 5. User stories and acceptance criteria

IDs are referenced by `PLAN.md` and `DESIGN-PROMPT.md`.

### Accounts and access

**US-01: Sign in.** As a technician, I want to sign in with email and password so only IT staff can manage incidents.
- Wrong email or password shows one generic error ("Email or password is incorrect").
- More than 5 failed attempts per minute from one IP is rate-limited (HTTP 429, with a friendly message).
- Session is an httpOnly, SameSite=Lax cookie. It expires after 8 h of inactivity. Sign out ends it on the server.
- Disabled users can't sign in.
- In demo mode, the sign-in page shows the demo credentials.

**US-02: Manage users (Admin).** As an admin, I want to add, disable and reset passwords for staff accounts.
- Create a user with name, email, role (`ADMIN` / `TECHNICIAN`) and a temporary password (min 12 chars).
- Disable or enable a user; an admin can't disable themselves.
- Every change is written to the audit log.

### Monitors

**US-03: Create and edit a monitor (Admin).** As an admin, I want to add a check for a lab service so it's watched automatically.
- Types and their required fields:
  - **HTTP(S):** URL, method (GET/HEAD), expected status codes (default 200–399), optional keyword the body must contain, verify-TLS toggle, optional CA certificate.
  - **TCP:** host, port.
  - **DNS:** record name, record type (A/AAAA/CNAME/MX/SRV/TXT), DNS server IP, optional expected value.
  - **LDAP(S):** URL (`ldaps://host:636`), bind DN, bind password (encrypted at rest), optional search base + filter, TLS servername override, optional CA certificate.
  - **Ping:** host.
  - **Simulated** (demo mode only): failure probability, plus a forced outage flag.
- Common fields: name, service, interval (20–3600 s, default 60), timeout (1–30 s, default 10), failure and recovery thresholds (1–10, default 2), enabled.
- Validation errors appear next to the field (shared Zod schema on client and server).
- Secrets are never returned to the browser after saving (the field shows "•••• saved; leave blank to keep").

**US-04: Test before saving.** As an admin, I want a "Test now" button so I know the check works before I save it.
- Runs the check once from the server, shows OK/failed, latency, a message and details (e.g. resolved IPs, certificate expiry date) within the timeout.
- Doesn't store a result or change any status.

**US-05: Live dashboard.** As a technician, I want one screen showing every monitor's current state.
- Lists monitors grouped by service: status badge (icon + text), last check time, latency, 24 h uptime % and a latency sparkline.
- Updates without a page refresh within 2 s of a new result (SSE).
- Open, unacknowledged incidents are pinned at the top.
- If the worker heartbeat is more than 2 minutes old, a "Checker offline" banner appears.
- Empty state: "No monitors yet", with a button to add one (Admin) or an explanation (Technician).

**US-06: Monitor detail.** As a technician, I want history for one monitor to see when and how it failed.
- Latency chart (last 24 h, with a 7 d toggle), and uptime % for 24 h / 7 d / 30 d.
- Last 50 check results: time, OK/failed, latency, message.
- For HTTPS and LDAPS: certificate expiry date and days remaining; amber at 30 days or fewer, red at 7 or fewer.
- Status-change events (UP→DOWN etc.) shown on the chart.

**US-07: Pause, resume, delete (Admin).** As an admin, I want to pause a monitor during maintenance or delete one I don't need.
- Pause sets the monitor to `PAUSED`: no checks run and it doesn't count toward uptime.
- Delete requires typing the monitor name to confirm, and deletes its results and rollups.
- Both are recorded in the audit log.

### Check engine

**US-08: Scheduled checks.** As IT, I want checks to run reliably on schedule.
- Each enabled monitor runs every `interval` seconds, ±10% jitter.
- At most `WORKER_CONCURRENCY` (default 10) checks run at once. A check that exceeds its timeout is recorded as a failure with "Timed out after N ms".
- Each result is stored as `CheckResult` (ok, latencyMs, message, details) and published as an event.
- Status changes follow the state machine in §4 using consecutive counts.
- The worker writes a heartbeat every 30 s.
- If a check driver throws an error, it's recorded as a failed result and never crashes the worker.
- Monitors added, edited or paused in the UI are picked up within 10 s without restarting the worker.

### Incidents

**US-09: Automatic incident.** As a technician, I want an incident opened automatically when a service goes down so nothing is missed.
- When a service changes to `OUTAGE` and has no open incident, an incident opens with: title "<Service> outage", status `INVESTIGATING`, source `AUTO`, impact `MAJOR` if every monitor in the service is DOWN and `MINOR` otherwise.
- A system update is added: internal update "Automated: <monitor> failing: <error message>", and public update "We're aware of a problem with <Service> and are investigating."
- If the service already has an open incident, an internal update is added to that incident instead.

**US-10: Discord alerts.** As a technician, I want alerts in our Discord channel.
- Alerts are sent when an incident opens, on every public update, and when it's resolved. Each includes the service, status, message and a link to the staff incident page.
- Settings has a "Send test message" button.
- Failed deliveries are logged in `NotificationLog` and retried once after 30 s; they never block the check or the incident.

**US-11: Acknowledge.** As a technician, I want to acknowledge an incident so the team knows someone's on it.
- "Acknowledge" records who and when; the incident is no longer pinned as unacknowledged.
- MTTA = acknowledgedAt − startedAt.

**US-12: Post updates.** As a technician, I want to post updates and change the incident status.
- The form has the message (required, max 2,000 chars), a new status, and a public/internal toggle (default public).
- Public updates appear on the status page within 30 s and are sent to Discord.

**US-13: Recovery.** As a technician, I want the incident to reflect recovery automatically.
- When every monitor in an incident's services is UP again, the system moves it to `MONITORING` and posts the public update "<Service> has recovered. We're monitoring to make sure it stays stable."
- If a service fails again while the incident is in `MONITORING`, it goes back to `INVESTIGATING` (no new incident).

**US-14: Resolve with root cause.** As a technician, I want to close the incident and record why it happened.
- Resolving requires an internal root-cause note (min 20 chars) and an optional public closing message.
- Records resolvedAt; MTTR = resolvedAt − startedAt.
- Resolved incidents are read-only except for adding internal notes.

**US-15: Manual incident.** As a technician, I want to open an incident myself for problems checks can't see (e.g. "Printers on the shop floor not printing").
- Pick one or more services, title, impact and a first public update.
- Source `MANUAL`; it doesn't change monitor status.

### Status page

**US-16: Public status page.** As a Bayview employee, I want to check whether a system is down before I call IT.
- Overall banner: "All systems operational", "Partial outage" or "Major outage" (icon + text + colour).
- Service groups → services: current status and a 90-day uptime bar (one segment per day, with a tooltip showing date and uptime %, and "No data" for days without data).
- Active incidents at the top, with public updates newest first. Past incidents from the last 14 days below.
- No hostnames, IPs, monitor names or raw error messages anywhere on public pages.
- Refreshes every 30 s; shows "Last updated <time>".
- Works on a phone (360 px wide and up).

**US-17: Public incident page.** As an employee, I want to read the full timeline of an incident.
- Title, affected services, impact, status, and the public updates timeline with timestamps (America/Toronto).

**US-18: Manage services and groups (Admin).** As an admin, I want to organize what staff see.
- Create, edit and reorder groups and services (name, description, public flag).
- A service with monitors can't be deleted until its monitors are moved or deleted.

### Operations

**US-19: Audit log (Admin).** As an admin, I want to see who changed what.
- Records sign-ins, user changes, monitor and service changes, incident actions and notification-setting changes (actor, action, entity, time, details).
- Filterable by user and action; paginated; read-only.

**US-20: Data retention.** As IT, I want history kept without filling the disk.
- A daily job rolls up raw results into `DailyUptime` (total checks, OK checks, average latency per monitor per day), then deletes raw results older than `RETENTION_DAYS` (default 14).
- The 90-day bars and 30-day uptime use the rollups.

### Demo

**US-21: Demo mode.** As a portfolio reviewer, I want to see the whole thing working without Eric's lab.
- `npm run demo` (Docker) starts everything at `http://localhost:3000` with `DEMO_MODE=true`.
- Seeds the Bayview services, simulated monitors, 90 days of rollups, 3 past incidents with full timelines, and demo accounts (admin and technician).
- A "Demo mode" banner appears in the staff app.
- The Demo controls page (Admin) can "Simulate outage" / "End outage" for any service, so the reviewer can watch the whole workflow (alert → incident → recovery) in about 3 minutes.
- Includes two real checks (the app's own Postgres over TCP, and its own web UI over HTTP) to show that real drivers work.

---

## 6. Feature priority

| MVP (this build) | v2 (later, not now) |
|---|---|
| HTTP, TCP, DNS, LDAP(S), Ping, Simulated checks | Degraded state (slow-response threshold) |
| Services, groups, public status page with 90-day bars | Correlating several failing services into one incident |
| Auto + manual incidents, ack, updates, resolve with root cause | osTicket integration: auto-open a ticket for each incident |
| Discord webhook alerts | Email alerts (Mailpit for local testing), re-alert if unacknowledged |
| Live dashboard (SSE), monitor detail, cert expiry display | Scheduled maintenance windows (suppress alerts, show on status page) |
| Local accounts, Admin/Technician roles, audit log | AD sign-in over LDAPS limited to an IT group |
| Retention + daily rollups, worker heartbeat | Cert-expiry alerts, MTTA/MTTR reports page, CSV export |
| Demo mode with seeded history and outage simulator | Status page subscriptions, multiple workers |

---

## 7. Data model

```
User            id, email (unique), name, passwordHash, role ADMIN|TECHNICIAN, isActive, createdAt, lastLoginAt
Session         id (random 32 bytes), userId -> User, createdAt, lastSeenAt, expiresAt
ServiceGroup    id, name, sortOrder
Service         id, groupId -> ServiceGroup, name, description, isPublic, sortOrder
Monitor         id, serviceId -> Service, name, type HTTP|TCP|DNS|LDAP|PING|SIMULATED, intervalSec, timeoutMs,
                failureThreshold, recoveryThreshold, config JSONB (type-specific, no secrets),
                secretEnc BYTEA? (AES-256-GCM: bind password / none), enabled, status PENDING|UP|DOWN|PAUSED,
                consecutiveFailures, consecutiveSuccesses, lastCheckedAt, lastStatusChangeAt, createdAt, updatedAt
CheckResult     id BIGSERIAL, monitorId -> Monitor, checkedAt, ok, latencyMs, message, details JSONB
                index (monitorId, checkedAt DESC)
StatusEvent     id, monitorId -> Monitor, fromStatus, toStatus, at
DailyUptime     (monitorId, day DATE) PK, totalChecks, okChecks, avgLatencyMs
Incident        id, title, status INVESTIGATING|IDENTIFIED|MONITORING|RESOLVED, impact MINOR|MAJOR, source AUTO|MANUAL,
                startedAt, acknowledgedAt?, acknowledgedById?, resolvedAt?, rootCause?, createdById?
IncidentService (incidentId, serviceId) PK
IncidentUpdate  id, incidentId -> Incident, status, message, isPublic, authorId? (null = system), createdAt
NotificationChannel  id, type DISCORD, name, webhookUrlEnc BYTEA, enabled, createdAt
NotificationLog id, channelId, incidentId?, event OPENED|UPDATED|RESOLVED|TEST, ok, error?, sentAt
AuditLog        id, userId?, action, entityType, entityId?, details JSONB, ip, createdAt
AppSetting      key PK, value JSONB   (e.g. worker.heartbeatAt, retention.lastRunAt)
```

Relationships: Group 1–n Service 1–n Monitor 1–n CheckResult. Incident n–n Service. Incident 1–n IncidentUpdate.

---

## 8. Non-functional requirements

| Area | Requirement |
|---|---|
| **Security** | argon2id password hashes; session cookies httpOnly + SameSite=Lax (+ Secure when served over HTTPS); mutating API calls require the `X-Requested-With: bayview-status` header (CSRF guard); `@fastify/helmet`; sign-in rate limit; secrets encrypted with AES-256-GCM using `APP_ENCRYPTION_KEY`; secrets never logged or returned to the client; public endpoints return a separate, filtered data shape (no hosts, IPs or errors); role checks on every staff endpoint; Zod validation on every input. |
| **Reliability** | A failing driver or notifier never crashes the worker; the worker reloads config every 10 s; Postgres LISTEN reconnects automatically; worker heartbeat is visible in the UI. |
| **Performance** | Dashboard loads in under 1 s with 50 monitors on Eric's laptop; status page API under 200 ms (served from rollups); the worker handles 50 monitors at 20 s intervals. |
| **Resource use** | 3 containers in demo mode (db, app, worker); under 1 GB RAM total; raw data under 100 MB at default retention. |
| **Accessibility** | WCAG 2.1 AA: status never shown by colour alone (icon + text), contrast ≥ 4.5:1, full keyboard navigation, visible focus, live updates announced politely (`aria-live="polite"`) without stealing focus, respects `prefers-reduced-motion`. |
| **Compatibility** | Develop and run natively on Windows 11 (PowerShell) and in Docker (Linux containers); CI on Ubuntu. Latest Chrome, Edge, Firefox and iOS Safari. |
| **Time** | All times stored in UTC; displayed in America/Toronto. |
| **Cost** | $0. No paid services, no card-gated sign-ups. Discord webhook only. |

---

## 9. Success metrics

**Product (measured in the lab)**
- Detects a stopped service within 2 intervals plus 10 s (about 2.2 min at the default 60 s interval).
- Discord alert arrives within 15 s of the incident opening.
- MTTA and MTTR are recorded for every drill. *(16 Dec 2026: recorded for the three drills run.)*

**Portfolio**
- A clean clone runs demo mode with `npm run demo` in under 5 minutes on a machine with Docker.
- CI is green: lint, typecheck, unit/integration tests, build, and a Playwright end-to-end run of the core workflow.
- Unit test coverage of 80% or more on `packages/core` (state machine, incident logic, uptime maths, drivers).
- README has screenshots, a GIF of the outage-to-recovery flow, an architecture diagram, and 5 outage drill write-ups. *(16 Dec 2026: scope cut to 3 write-ups, DRILL-01, 02 and 05; DRILL-03 and 04 are kept as procedures.)*
- Eric can explain the state machine, SSE flow, secret encryption and the public/staff data split in an interview.

---

## 10. Risks and open questions

| Risk | Impact | Mitigation |
|---|---|---|
| Docker containers can't reach the VMware NAT network (10.10.10.0/24) | Lab checks fail in Docker | **Phase 0 spike** tests this first. Lab mode runs natively on Windows regardless; Docker is for demo mode. |
| LDAPS certificate is issued by the lab's own AD CS root CA | TLS errors | Per-monitor CA certificate upload + TLS servername override; documented in DRILL-04. |
| OpenVPN on UDP can't be checked like a TCP port | No direct VPN check | Ping FW01's WAN (192.0.2.10) + HTTPS check on the OPNsense web UI; TCP 1194 check if OpenVPN runs on TCP. |
| ICMP differs between Windows and Linux | Ping driver breaks in one mode | Use a cross-platform ping library; Ping driver tests run in CI; TCP is the recommended check for most services. |
| Scope creep (degraded state, correlation, maintenance windows) | Build drags past 3 weeks | Hard MVP line in §6; v2 list stays out until Phase 7 is done. |
| Disk space | Lab or repo fails | No new VMs; 3 small containers; 14-day retention. |
| Code written by Claude Code that Eric can't explain | Weak interviews | Every phase ends with Eric writing a short "how it works" note in `docs/notes/` before moving on. |

**Open questions (don't block Phase 0):**
1. Does the lab's OpenVPN server use UDP or TCP?
2. DC01's IP and the AD domain name (placeholders `<DC01_IP>` and `bayview.local` are used).
