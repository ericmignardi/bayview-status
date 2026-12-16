# Phase 4 notes: incidents and Discord alerts

> Drafted with Claude Code at the end of Phase 4 (15 Dec 2026). PLAN.md asks for these notes in my own words, so the self-check questions at the end are for me to answer before Phase 5.

## What Phase 4 delivered

The core workflow runs end to end: a check fails, an incident opens by itself, Discord hears about it, a technician acknowledges and posts updates, the check recovers, the incident moves to Monitoring on its own, and someone resolves it with a root cause. Stories: **US-09 to US-15**. 491 tests in total; `packages/core` coverage is 97.5% of statements.

| Piece | Where | What it does |
|---|---|---|
| Schemas | `packages/shared/src/incidents.ts`, `notifications.ts` | Requests and responses for incidents and channels; the Discord URL check; the `incident.changed` event |
| Incident rules | `packages/core/src/incidents/incidentRules.ts` | Pure decisions: open / attach / re-fail / recover, ack, update, resolve |
| MTTA / MTTR | `packages/core/src/incidents/metrics.ts` | `acknowledgedAt − startedAt`, `resolvedAt − startedAt` |
| Discord message | `packages/core/src/notify/discord.ts` | Builds the embed (title, colour, status, impact, services, link) |
| Notifier | `packages/core/src/notify/notifier.ts` | Sends one webhook with a timeout; never throws; one retry after 30 s |
| Incident service | `packages/db/src/incidents/incidentService.ts` | Loads state, asks the rules, writes the result, inside the caller's transaction |
| Dispatcher | `packages/db/src/incidents/dispatch.ts` | Sends alerts after commit to every enabled channel; writes `NotificationLog` |
| Worker wiring | `apps/worker/src/runCheck.ts` | Calls the incident service when a monitor's status changes |
| API | `apps/api/src/routes/staff/incidents.ts`, `notifications.ts` | Incident actions (any staff); channels (admins only) |
| Pages | `apps/web/src/admin/Incidents.tsx`, `IncidentDetail.tsx`, `ResolveIncidentDialog.tsx`, `NewIncidentDrawer.tsx`, `Notifications.tsx` | The screens from the design, plus the pinned strip on the dashboard |

## How the pieces fit together

### 1. Rules vs. the database: why the incident service is split

PLAN put `incidentService.ts` in `packages/core`, but core must stay pure, and `@bayview/db` already imports `@bayview/core`, so core can't import Prisma without a dependency cycle. So there are two halves:

- **`incidentRules.ts` (core)** takes plain values ("this service's monitors are DOWN, UP; this is its open incident") and returns a **plan**: `{ kind: 'open', title, impact, updates }`, `{ kind: 'attach', newStatus, updates }`, a recovery, or nothing. It has no I/O, so table tests in `packages/core/test/incidentRules.test.ts` cover every rule.
- **`incidentService.ts` (db)** loads that state, calls the rule, and writes what it says: the `Incident`, its `IncidentUpdate`s, the `incident.changed` NOTIFY. It returns the **alerts** to send, but doesn't send them.

The rules for a monitor changing status:

```
monitor → DOWN, service has no open incident       → open AUTO incident, INVESTIGATING,
                                                     MAJOR if every active monitor is down, else MINOR,
                                                     + internal "Automated: <monitor> failing: <error>"
                                                     + public  "We're aware of a problem with <service>…"
monitor → DOWN, service has an open incident       → internal update on that incident
             ...it's AUTO and in MONITORING        → back to INVESTIGATING + public update
monitor → UP, every monitor of an open AUTO
             incident's services is UP again       → MONITORING + public "<service> has recovered…"
```

Recovery and re-failure only move **AUTO** incidents. A manual incident ("printers not printing") is about something the checks can't see, so a check recovering mustn't close it.

### 2. One check, start to finish (PLAN §1 steps 1–6)

```
Worker runCheck:
  driver runs (no transaction)
  BEGIN
    lock Monitor row (FOR UPDATE)             ← a pause from the UI can't race us
    INSERT CheckResult, state machine, UPDATE Monitor, NOTIFY check.result
    if the status changed:
      INSERT StatusEvent, NOTIFY monitor.status
      applyMonitorStatusChange(tx, …)
        lock Service row (FOR UPDATE)          ← "one open incident per service"
        read the service's enabled monitors (sees our own UPDATE above)
        rules → INSERT/UPDATE Incident + updates, NOTIFY incident.changed
  COMMIT                                       ← all NOTIFYs are delivered now, together
  dispatcher.send(alerts)                      ← only now, and without awaiting
```

**Why lock the service row?** Two monitors of one service can fail in the same second, in two transactions. Without a lock both would see "no open incident" and open one each. With `SELECT … FROM "Service" … FOR UPDATE`, the second waits until the first commits, then sees the incident and only adds an internal update. A test fires both at once and checks there's one incident.

**Lock order** is always Monitor → Service → Incident (the API's actions only take Service → Incident), so two transactions can never wait on each other in a circle.

**Why alerts go after commit:** if the transaction rolled back, Discord would announce an incident that doesn't exist. Sending after commit also means a slow Discord never holds a database lock.

### 3. People's actions (API)

`POST /api/incidents` (manual), `/:id/acknowledge`, `/:id/updates`, `/:id/resolve`. Each route does the same three things:

1. In **one transaction**: the incident service function, plus `writeAudit(tx, …)`. Either both are saved or neither is.
2. After commit: `dispatcher.send(alerts)`. Only **public** updates become alerts; acknowledging and internal notes never leave the app.
3. Return the full incident, so the page updates without another request.

The rules return errors with a code (`IncidentRuleError` with CONFLICT or BAD_REQUEST); the API's error handler turns them into 409/400 in the normal error shape. Examples: acknowledging twice (409), resolving twice (409), a public update on a resolved incident (400), a manual incident on a service that already has one open (409).

Resolve always adds one **public** RESOLVED update (the closing message, or "This incident has been resolved."), so the status page and Discord show it's over. The root cause itself stays internal.

### 4. Discord: delivery that can't hurt anything

- **The URL is a secret.** `https://discord.com/api/webhooks/<id>/<token>`: anyone with it can post to the channel. It's encrypted with AES-256-GCM (same helper as LDAP passwords), never returned (the channel DTO simply has no URL field), never in the audit log (only `webhookChanged: true/false`), and log redaction covers `*.webhookUrl`.
- **Only Discord hosts are accepted** (`discord.com`, `discordapp.com`, https, port 443, `/api/webhooks/…`). Otherwise an admin, or someone with an admin's session, could make the server send requests to internal addresses.
- **Errors never echo the URL.** fetch error messages can contain it, so the notifier reports only the HTTP status or the socket error code (`Could not reach Discord (ENOTFOUND)`).
- **`allowed_mentions: { parse: [] }`**, so a technician typing "@everyone" in an update can't ping the whole server.
- **Retry:** `deliverWithRetry` tries once and, if it failed, once more 30 s later (an `unref`ed timer, so it doesn't keep the worker alive). Every attempt writes a `NotificationLog` row. Nothing here throws back into a check or a request. "Send test message" is the exception: one attempt, awaited, so the admin sees the result.
- **Who sends what:** the worker sends the automatic alerts (opened, recovered, re-failed); the API sends the ones people trigger (manual open, public updates, resolve). Both use the same dispatcher from `@bayview/db`.

### 5. Live updates and the pinned strip

Every incident change sends `incident.changed { incidentId }` (ids only, like Phase 3). `useEvents` invalidates the dashboard, the incident lists, that incident and the delivery log. The dashboard response now includes `pinnedIncidents`: open incidents with no `acknowledgedAt`, oldest first. The same list drives the red count next to **Incidents** in the sidebar. Acknowledging removes it from the strip on every open dashboard within a second.

### 6. MTTA and MTTR

Computed on read from three timestamps, never stored: `mttaMs = acknowledgedAt − startedAt`, `mttrMs = resolvedAt − startedAt` (null until they happen). For an AUTO incident `startedAt` is the time of the check that made the monitor DOWN, so detection time (2 intervals) isn't counted in MTTA/MTTR.

## Decisions and deviations

- **Incident service split** between core (rules) and db (writes), as explained above. PLAN.md has a note.
- **AUTO-only recovery and re-failure** (see §1).
- **Disabled monitors don't count**, same as on the dashboard, so a disabled monitor stuck at DOWN can't block recovery.
- **A manual incident can't be opened on a service that already has an open one** (409, "post an update there instead"). This keeps "one open incident per service" true for the worker.
- **Impact isn't raised automatically** when a second monitor fails later; a person can say so in an update.
- **Status changes made in the API (pause/resume) don't trigger incident rules.** Only check results do, as in PRD §4.
- **New-incident form:** services are checkboxes grouped by service group (simpler and fully keyboard/screen-reader friendly), and there's no initial-status picker: a manual incident always starts as Investigating (the design had one; US-15 doesn't ask for it).
- **Incident detail:** the design's "Discord" side card (per-incident delivery status) and "Public page" link are left out. Deliveries are on the Notifications page, and the public page comes in Phase 5.
- **Discord colours** match the web badges from the design: Investigating/Identified blue, Monitoring amber, Resolved green.
- **Several channels are allowed** (the design shows one card), each with its own name, toggle, test button and Remove.

## Run and verify

```powershell
npm run db:up
npm run dev
```

1. **Admin → Notifications:** paste a Discord webhook URL (channel settings → Integrations → Webhooks), **Add channel**, then **Send test message**. The message appears in Discord and in "Recent deliveries". Try `https://example.com/x`: the error appears under the field.
2. Run `npm run db:seed:checks` (if not done) and `npm run target`. The "Test target (HTTP)" monitor goes UP.
3. Stop the target (Ctrl+C). After two failures (about 40 s) the dashboard shows a red **Needs acknowledgement** strip, the sidebar shows **Incidents 1**, and Discord gets "Incident opened". (Note: the seed's "Closed port" monitor is always DOWN and in the same service, so with the self-check seed the incident opens straight away and the target only adds an internal update. For a clean drill, put the target's monitor in its own service.)
4. **Acknowledge** (strip or list). Open the incident: MTTA appears. Post a **public** update with status Identified (Discord gets it), then an **internal** note (Discord doesn't).
5. Start the target again. After two successes the incident moves to **Monitoring** with "…has recovered…" (Discord gets it).
6. **Resolve…**: a root cause under 20 characters is refused next to the field; a real one resolves it. The page turns read-only with the root cause shown, and only internal notes can be added.
7. **Incidents → New incident:** tick a service, title, impact, first update → you land on the new incident.
8. `npm test` runs everything; `npx vitest run packages/db/test/incidentService.db.test.ts` shows the rules against Postgres, including two monitors failing at the same time.

Verified on 15 Dec 2026 over HTTP (API + worker + test target + a local stand-in for the Discord webhook, throwaway database):
- Target stopped at 14:57:17 UTC; the incident opened at 14:57:44 (27 s, 2 failures at a 20 s interval); the Discord POST arrived 131 ms later.
- Pinned on the dashboard → acknowledged (MTTA 33 s) → no longer pinned.
- Public update (sent) and internal note (not sent); recovery → Monitoring with its system update (sent); a 5-character root cause got a 400; resolved (MTTR 98 s).
- 4 Discord messages (opened, update, recovered, resolved) and 4 `NotificationLog` rows, all OK.

## Still open

- **Real Discord:** the run above used a local stand-in, because the API only accepts discord.com URLs. *(16 Dec 2026: the real `#it-alerts` webhook is set up and the test message arrived; the drills exercise real incident alerts.)*
- **Browser click-through** of the new pages (and a keyboard-only pass). The Chrome extension wasn't connected during the build, same as Phase 3.
- Re-run the lab spike before Phase 6 (from Phase 0).

## Self-check before Phase 5

1. Why do the incident rules live in `packages/core` but the code that writes incidents lives in `packages/db`? What would break if core imported Prisma?
2. Two monitors of the same service fail in the same second. Walk through the locks and explain why only one incident opens.
3. Why are Discord alerts sent *after* the transaction commits, and why doesn't the worker wait for them?
4. Where does the webhook URL stop being plaintext? List every place it could leak (response, audit log, logs, error messages) and what stops it in each.
5. Why do recovery and re-failure only apply to AUTO incidents?
6. Which updates go to Discord and which don't? Why is acknowledging not an alert?
7. How are MTTA and MTTR calculated, and why aren't they stored?
