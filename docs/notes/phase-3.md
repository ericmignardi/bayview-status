# Phase 3 notes: staff app, services, monitors and live dashboard

> Drafted with Claude Code at the end of Phase 3 (15 Dec 2026). PLAN.md asks for these notes in my own words, so the self-check questions at the end are there for me to answer before Phase 4.

## What Phase 3 delivered

An admin can configure services, groups and monitors in the UI, test a check before saving it, and watch every monitor update live. Stories: **US-03, US-04, US-05, US-06, US-07, US-18**. 347 tests in total; `packages/core` coverage is 96.7% of statements.

| Piece | Where | What it does |
|---|---|---|
| API schemas | `packages/shared/src/services.ts`, `monitorsApi.ts`, `dashboard.ts` | Requests and responses for services, monitors, dashboard and detail; used by API and web |
| Field errors | `packages/shared/src/api.ts` (`fieldErrorsFromZod`) | Zod issues → `{ "config.url": [...] }`, the same keys on client and server |
| Target summary | `packages/shared/src/monitors.ts` (`describeTarget`) | `dc01:636`, `A example.com @1.1.1.1`… for staff screens |
| Uptime maths | `packages/core/src/uptime/uptime.ts` | Uptime %, rollup + raw day merge, certificate expiry level |
| Services API | `apps/api/src/routes/staff/services.ts` | Groups and services CRUD, reorder, delete guard |
| Monitors API | `apps/api/src/routes/staff/monitors.ts` | CRUD, write-only secret, pause/resume, delete with typed name, Test now |
| DTO mapper | `apps/api/src/lib/monitorDto.ts` | The only place a monitor becomes JSON: `secretEnc` → `hasSecret` |
| Read models | `apps/api/src/lib/stats.ts`, `routes/staff/dashboard.ts` | Dashboard, stats, latency buckets, last 50 results (all aggregated in SQL) |
| Event hub | `apps/api/src/lib/events.ts` | One `pg` client that LISTENs, validates events, fans out, reconnects |
| SSE endpoint | `apps/api/src/routes/staff/events.ts` | `GET /api/events` for signed-in staff, keep-alive every 25 s |
| Publish helper | `apps/api/src/lib/publish.ts` | `pg_notify` from the API (`config.changed`, pause/resume status changes) |
| Live hook | `apps/web/src/hooks/useEvents.tsx` | EventSource → TanStack Query invalidation, live status, announcements |
| Pages | `apps/web/src/admin/Dashboard.tsx`, `Services.tsx`, `MonitorForm.tsx`, `MonitorDetail.tsx` | The four screens from the design |

## How the pieces fit together

### 1. The live path, end to end

```
Worker: runCheck → INSERT CheckResult → pg_notify('bayview_events', check.result) → COMMIT
                                                     │
Postgres delivers the NOTIFY on commit               ▼
API: EventHub (one pg client, LISTEN bayview_events)
       parse payload with workerEventSchema (bad payloads are dropped)
       → every subscriber = every open GET /api/events response
       → writes  "event: check.result\ndata: {...}\n\n"
                                                     │  SSE over plain HTTP + session cookie
Browser: EventsProvider (one EventSource per tab)    ▼
       collect query keys for 500 ms → invalidate ['dashboard'], ['monitor', id]
       → TanStack Query refetches GET /api/dashboard (and the detail queries if open)
       → the row tints for 1.8 s; a status change is announced (aria-live="polite")
```

The events carry **ids only**. The browser never trusts an event's data; it asks the API again, which runs the same role checks as any other request. That keeps NOTIFY payloads tiny (Postgres caps them at 8000 bytes) and means the SSE stream can't leak anything the API wouldn't return.

**Why batch invalidations?** 50 monitors at 20 s intervals is 2.5 events a second. Without batching, the dashboard would refetch 2.5 times a second; with it, at most twice.

**Reconnects.** The browser's EventSource reconnects by itself (the server sends `retry: 3000`). The API's LISTEN client reconnects too, with backoff from 1 s to 30 s. Events sent while either side was disconnected are lost, so after any reconnect the browser refetches everything (on its own `open` event, or when the API sends `resync`). If the server *refuses* the stream (HTTP 401 after the session expired), EventSource gives up. The hook then re-checks the session, so the layout sends the user to sign-in.

### 2. "Checker offline"

The worker writes `AppSetting["worker.heartbeatAt"]` every 30 s. `GET /api/dashboard` reads it and decides `offline` on the server (older than 2 minutes, or missing), so a wrong clock on someone's PC can't fake it. A dead worker sends no events, so the dashboard also polls every 30 s. The banner therefore appears 2 to 2.5 minutes after the worker stops.

### 3. Secrets are write-only

- On save, `bindPassword` is encrypted with AES-256-GCM into `Monitor.secretEnc` (Phase 2 helper).
- Every response goes through `toMonitorDto`, which turns `secretEnc` into `hasSecret: true/false`. No route can return the ciphertext by accident, and tests check the password is absent from every GET body and every audit row.
- On edit, a **blank** password means "keep the saved one". Switching the type away from LDAP drops the secret, and switching *to* LDAP requires a new one.
- **Test now** on an edit form sends `monitorId`. If the password field is blank, the server decrypts the saved password itself. The browser never sees it.

### 4. Editing a monitor vs. the worker

The scheduler notices an edit because `updatedAt` changes (Prisma bumps it on `monitor.update`, while the worker writes its runtime fields with raw SQL). On top of that:

- If the **target** changes (type, config or password), the old status says nothing about the new target, so the API resets it to `PENDING` with a `StatusEvent`. A rename doesn't.
- **Pause/resume** lock the row with `SELECT … FOR UPDATE`, like the worker does, then write the status, a `StatusEvent` and a `monitor.status` NOTIFY. A check that was already running when you paused is dropped by the worker (it sees `PAUSED` under the same lock).
- **Delete** checks the typed name on the server, then cascades to results, status events and rollups.

### 5. The numbers on the screens

All aggregation happens in Postgres, so the API never loads raw rows:

- **Dashboard:** one `GROUP BY` for 24 h uptime, one for 24 hourly latency averages (successful checks only, so timeouts don't flatten the line), and one `LATERAL … LIMIT 1` per monitor for the last latency (an index lookup each).
- **Detail:** 24 h and 7 d uptime from raw results. 30 d = `mergeDayCounts(rollups, raw)`: Phase 5's `DailyUptime` rollups for older days, raw results where they still exist (raw wins for the same day). Latency buckets: 5 minutes for 24 h, hourly for 7 d. A bucket where every check failed has no average and shows as a gap.
- **Certificate:** taken from the newest check in the last 7 days whose `details.tls` exists; `certExpiry` turns it into days left and a level (≤ 30 amber, ≤ 7 red, < 0 expired).

### 6. Validation in one place

The form validates with the same `monitorRequestSchema` the API uses. Both turn Zod issues into dotted keys (`config.url`, `timeoutSec`) with `fieldErrorsFromZod`, so a server error lands next to the same input as a client error. The API adds what only it can know: an unknown service, a missing saved password, SIMULATED outside demo mode, a duplicate name.

## Decisions and deviations

- **Unacknowledged incidents aren't pinned on the dashboard yet.** That's part of US-05, but PLAN puts it in Phase 4 with incidents.
- **The event is `config.changed`** (entity: monitor, service or service_group) rather than `monitor.changed`, so service and group edits refresh open dashboards too.
- **No separate Monitors list page:** the dashboard is the list, with "Add monitor" for admins.
- **The dashboard sparkline covers the last 24 h, hourly**, not the "last hour" in the design, to match the 24 h uptime column next to it.
- **Reordering uses move up/down buttons**, not drag and drop: keyboard and screen-reader friendly, same API.
- **The chart's arrow-key stepping from the design isn't built;** a "View as table" section has the same numbers instead.
- **New rule: the timeout must be shorter than the interval.** Otherwise a 20 s interval with a 30 s timeout could never finish on schedule.
- **Simulated type in the form:** shown only when editing a monitor that's already simulated, because the web app can't see `DEMO_MODE` until Phase 6. The API refuses new simulated monitors outside demo mode either way.
- **Known limit:** an open SSE stream isn't cut when the session expires or the user signs out. It carries ids only; the next normal request gets 401 and the page goes to sign-in.
- **Verified over HTTP, not in a browser:** the Chrome extension wasn't connected during the build. I still need to do a browser click-through.

## Run and verify

```powershell
npm install
npm run db:up
npm run db:migrate
npm run db:seed            # admin + Bayview services
npm run db:seed:checks     # optional: 4 self-check monitors
npm run dev
```

1. Sign in at http://localhost:5173/admin. The dashboard shows each service's monitors, with badges, targets, latency, 24 h uptime and sparklines.
2. **Add monitor** → DNS → name `example.com`, server `1.1.1.1` → **Test now** (Passed, resolved IPs) → **Add monitor**. Within about 30 s it turns UP on the dashboard without a refresh.
3. Try server `one.one`: the error appears under the DNS server field (from the client, and the same key comes back from the API).
4. Open the monitor: uptime cards, chart (24 h / 7 d), last results. For `https://example.com` the certificate card shows the expiry date.
5. **Pause** → the badge turns Paused and a marker appears on the chart. **Resume** → Pending, then Up. **Delete** needs the exact name.
6. **Services**: add a group and a service, reorder with the arrows, flip Public. Deleting a service with monitors is blocked.
7. Stop the worker (Ctrl+C in the worker pane, or run only `npm run dev -w @bayview/api` and `-w @bayview/web`). "Checker offline" appears within about 2.5 minutes.
8. `npm test` runs everything; `npx vitest run apps/api/test/events.db.test.ts` shows SSE delivery and the LISTEN reconnect.

Verified on 15 Dec 2026 through the Vite proxy (API + worker + web against a throwaway database):
- The DNS monitor tested OK in 28 ms, saved, was picked up by the worker without a restart and went PENDING → UP. Its events arrived on `/api/events`.
- example.com's certificate showed 69 days left.
- Pause → resume → wrong-name delete (400) → delete (204) all behaved.
- `checker.offline` turned true about 2.5 minutes after the worker stopped.

## Still open

- Browser click-through of the four pages (and a keyboard-only pass), which I couldn't do during the build.
- Re-run the lab spike before Phase 6 (from Phase 0).

## Self-check before Phase 4

1. Trace one failed check from the worker to a red badge in my browser. Which process holds the LISTEN connection, and why can't Prisma do it?
2. Why do events carry only ids? What would go wrong if `check.result` carried the error message and the browser displayed it directly?
3. What happens to events sent while the API's LISTEN connection was down, and how does the browser recover?
4. Why is "Checker offline" decided on the server, and why does the dashboard still poll every 30 s?
5. Where exactly does the bind password stop being plaintext, and how does Test now use the saved password without the browser ever seeing it?
6. Why does editing a monitor's target reset it to PENDING, but renaming it doesn't?
7. How is 30-day uptime calculated before and after Phase 5's rollup job exists?
