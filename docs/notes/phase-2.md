# Phase 2 notes: check engine

> Drafted with Claude Code at the end of Phase 2 (15 Dec 2026). PLAN.md asks for these notes in my own words, so the self-check questions at the end are there for me to answer before Phase 3.

## What Phase 2 delivered

The worker runs real checks on a schedule, stores every result, and moves each monitor between PENDING, UP and DOWN by the rules in PRD §4. Story: **US-08**. 240 tests in total; `packages/core` coverage is 96% of statements (the CI gate is 80%).

| Piece | Where | What it does |
|---|---|---|
| Secrets | `packages/core/src/crypto/secrets.ts` | AES-256-GCM encrypt/decrypt for LDAP bind passwords (and Discord webhooks in Phase 4) |
| State machine | `packages/core/src/status/stateMachine.ts` | Pure `applyResult(monitor, {ok})` → next status + counters; `pause` / `resume` |
| Service status | `packages/core/src/status/serviceStatus.ts` | Worst-of rule: any DOWN → OUTAGE, all UP → OPERATIONAL, else UNKNOWN |
| Drivers | `packages/core/src/drivers/` | HTTP, TCP, DNS, LDAP, Ping, Simulated: one signature, one result shape |
| Timeout wrapper | `packages/core/src/drivers/index.ts` | `withTimeout`, `runDriver`, `runMonitorCheck`: never throws, never hangs |
| Config schemas | `packages/shared/src/monitors.ts` | Zod schema for each monitor type's `config` (the Phase 3 form and API will use the same ones) |
| Event contracts | `packages/shared/src/worker.ts` | NOTIFY channel name, `check.result` / `monitor.status` payloads, heartbeat key |
| Check runner | `apps/worker/src/runCheck.ts` | driver → CheckResult → state machine → Monitor + StatusEvent → NOTIFY |
| Scheduler | `apps/worker/src/scheduler.ts` | Due times with ±10% jitter, p-limit pool, reload every 10 s |
| Heartbeat | `apps/worker/src/heartbeat.ts` | `AppSetting["worker.heartbeatAt"]` every 30 s |
| Debug CLI | `apps/worker/src/cli/checkOnce.ts` | `npm run check:once -- --monitor <id>`: run one check and print it, store nothing |
| Self-check seed | `packages/db/src/seed/checks.ts` | `npm run db:seed:checks`: 4 monitors under a hidden "Internal" service |
| Test target | `scripts/test-target.mjs` | `npm run target`: a tiny HTTP server to stop and start |

## How the pieces fit together

### 1. The life of one check

```
Scheduler tick (every 1 s)
  └─ monitor M is due and not already running → p-limit pool (WORKER_CONCURRENCY)
       └─ runCheck(M)
            1. performCheck: decrypt secretEnc (if any) → runMonitorCheck
                 a. Zod-parse M.config for M.type (bad config → failed result, no crash)
                 b. withTimeout: run the driver; at timeoutMs abort its signal and
                    return "Timed out after N ms"; a thrown error → failed result
            2. ONE transaction:
                 SELECT … FROM "Monitor" WHERE id = M FOR UPDATE   (lock the row)
                 paused / disabled / deleted meanwhile? → drop the result, stop
                 INSERT CheckResult
                 applyResult(row, outcome) → next status + counters
                 UPDATE Monitor (raw SQL, so updatedAt isn't touched)
                 pg_notify('bayview_events', check.result)
                 status changed? → INSERT StatusEvent + pg_notify(monitor.status)
               COMMIT  ← Postgres delivers the NOTIFYs only now
            3. log one line (info for a check, warn for a status change)
```

The network call happens **before** the transaction. A 10-second LDAP timeout never holds a database lock, and the lock is held only for a few fast writes.

### 2. The state machine

`applyResult` is a pure function: it gets the monitor's status, counters and thresholds plus `{ ok }`, and returns the next status and counters. A success resets the failure count and a failure resets the success count, so the thresholds mean *consecutive* results. With the defaults (2/2):

| From | Result | Becomes |
|---|---|---|
| PENDING | 2 successes in a row | UP |
| PENDING / UP | 2 failures in a row | DOWN |
| DOWN | 2 successes in a row | UP |
| PAUSED | anything | PAUSED (ignored) |

A single failure on an UP monitor doesn't change anything, so a monitor that flaps (fail, pass, fail, pass) stays UP. `pause()` and `resume()` are here too: resuming goes to PENDING with the counters reset, so the monitor has to prove its state again. The Phase 3 API will call them.

Because it's pure, the tests are just tables: every row is "status + counters + result → expected status + counters".

### 3. The drivers

Every driver has the same shape, `(config, secret, timeoutMs, signal) → { ok, latencyMs, message, details }`, so the worker doesn't care what kind of check it's running.

- **HTTP** (undici): passes if the status is inside `expectedStatus` (default `200-399`) and, if set, the keyword is in the first 1 MiB of the body. Redirects aren't followed, so a login page that answers 302 still counts as up. A custom connector reads the server certificate off the TLS socket, so `details.tls.validTo` is recorded even when "verify TLS" is off.
- **TCP:** connect, then close.
- **DNS:** asks the *configured* server (e.g. DC01), not Windows' own resolver, so it tests the DNS server itself. MX, SRV and TXT answers are turned into strings so they can be compared with `expected`.
- **LDAP** (ldapts): connect → TLS → bind → optional search. `details.stage` records where it stopped. That's the DRILL-04 distinction: `stage: "tls"` is a certificate problem, `stage: "bind"` with AD's `data 52e` / `data 532` is a wrong or expired password. The certificate is captured on the same connection through ldapts' `createSecureConnection` hook.
- **Ping:** the system `ping` command through the `ping` package, which spawns it without a shell. The shared schema rejects hosts starting with `-`, so a host can't inject options.
- **Simulated:** no network. It fails while `forcedOutage` is set, or at random with `failureProbability`.

Error messages are short and searchable, e.g. `Connection refused (ECONNREFUSED)`. They're for staff only; Phase 5's public API will never show them.

### 4. The scheduler

- Every **10 s** it re-reads monitors that are enabled and not paused. New monitors get a first check within the first 10% of their interval. Edited monitors (a different `updatedAt`) are checked straight away. Monitors that disappeared are dropped. That's how a change made in the UI is picked up within 10 s without a restart.
- Every **1 s** it starts the due monitors. The next due time is `interval × (1 ± 10%)`, so monitors with the same interval drift apart instead of all firing together.
- **p-limit** caps how many checks run at once at `WORKER_CONCURRENCY`, and an in-flight map stops a slow monitor from being started twice.
- **Shutdown** (Ctrl+C): stop scheduling, drop queued checks, wait up to 15 s for running ones, disconnect.

`updatedAt` only works as an "edited" signal because the worker writes its runtime fields (status, counters, last checked) with raw SQL, which Prisma's `@updatedAt` doesn't touch.

### 5. Events and heartbeat

The worker never talks to the API directly. It writes to Postgres and sends `pg_notify('bayview_events', …)` with tiny JSON payloads (ids, not data). In Phase 3 the API will `LISTEN` on that channel and forward events to browsers over SSE. The heartbeat is a timestamp in `AppSetting`; the dashboard will show "Checker offline" when it's more than 2 minutes old.

### 6. Secrets

`encryptSecret` stores `IV (12 bytes) | auth tag (16) | ciphertext`. A new random IV each time means the same password encrypts differently every time. The GCM tag means a tampered value or the wrong `APP_ENCRYPTION_KEY` fails loudly instead of decrypting to garbage. If the worker can't decrypt a secret, it records a failed check saying so and doesn't run the check.

## Decisions and deviations

- **Self-check monitors** have their own seed (`db:seed:checks`) and a non-public service, so lab mode never gets test monitors.
- **The test target is a Node script, not a Docker container:** no image to download, and it works the same in PowerShell. PLAN's `docker stop` was an example.
- **`check:once` stores nothing** (like "Test now"). Exit code: 0 passed, 2 failed, 1 usage error.
- **TLS servername override is offered for LDAP only**, as in PRD US-03. HTTP has the CA certificate and the verify toggle.
- **SIMULATED monitors aren't blocked when demo mode is off.** The Phase 3 API will refuse to create them outside demo mode.
- **LDAP certificate capture uses the same connection** (through ldapts' socket hook), not a second TLS connection as first planned.
- **Results for monitors paused, disabled or deleted mid-check are dropped**, so a pause is never undone by a check that was already running.
- **Driver results are called `CheckOutcome`** in code, to avoid clashing with Prisma's `CheckResult` model type.
- **Tests:** HTTPS and LDAPS tests generate a self-signed certificate at runtime (`selfsigned`), so no key files are committed. LDAP tests run the real ldapts client against a tiny fake LDAP server (`packages/core/test/ldapServer.ts`) that answers bind, search and unbind.

## Run and verify

```powershell
npm install
npm run db:up
npm run db:migrate
npm run db:seed:checks     # prints the 4 monitor ids
npm run dev -w @bayview/worker
```

1. Within about 30 s the log shows `monitor status changed`: App database and example.com go UP; the closed port and the test target go DOWN.
2. In a second terminal, run `npm run target`. About 20–40 s later the test target goes DOWN → UP.
3. Ctrl+C the target. About 20–40 s later it goes UP → DOWN.
4. `npm run check:once -- --monitor <id>` prints one result (try example.com to see the certificate details).
5. `npm run test:coverage` runs every test and prints the coverage of `packages/core`.

Verified on 15 Dec 2026: statuses settled UP / UP / DOWN (+ test target DOWN) on the second check, and the target went DOWN → UP → DOWN → UP as it was started and stopped, with matching `StatusEvent` rows.

## Still open

- Re-run the lab spike before Phase 6 (from Phase 0).
- Ping uses the system `ping` command; it was tested on Windows and runs in CI on Ubuntu.

## Self-check before Phase 3

1. Why does the network check run outside the transaction, and what does `FOR UPDATE` protect against?
2. Walk an UP monitor through fail, pass, fail, fail, pass, pass. What's its status after each result?
3. Why is the `pg_notify` call inside the transaction, and when does the listener actually receive it?
4. How does the scheduler notice that I edited a monitor, and why does that depend on the worker writing with raw SQL?
5. What stops one hung LDAP check from blocking the others, or from being started twice?
6. In an LDAPS failure, how do I tell a certificate problem from an expired service-account password?
7. What's stored in `secretEnc`, and what happens if `APP_ENCRYPTION_KEY` changes?
