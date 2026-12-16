# Phase 6 notes: demo mode and lab hookup

> Drafted with Claude Code on 15 Dec 2026, when the demo-mode half of Phase 6 was finished. The lab half (real monitors and Discord) is hands-on work in the lab, listed under "Still open". PLAN.md asks for these notes in my own words, so the self-check questions at the end are for me to answer before Phase 7.

## What Phase 6 delivered (so far)

A reviewer can clone the repo and run `npm run demo`: Docker builds and starts the database, the API with the web app, and the worker, then seeds 90 days of believable history. The Demo controls page then lets them break a service and watch the whole incident workflow. Story: **US-21**. 624 tests in total; `packages/core` coverage is 97.9% of statements.

| Piece | Where | What it does |
|---|---|---|
| Wall-clock helper | `packages/core/src/time/localDay.ts` (`localTimeToUtc`) | "09:12 on Dec 10 in Toronto" → a UTC instant, DST-safe |
| History planner | `packages/db/src/seed/demoHistory.ts` | Pure: which monitors, which days dip, the three incident timelines, recent raw results |
| Demo seed | `packages/db/src/seed/demo.ts`, `seed-demo.ts` | Writes the plan once, in one transaction; refuses unless `DEMO_MODE=true` |
| Shared demo shapes | `packages/shared/src/demo.ts` | Demo accounts, `GET /api/public/config` and demo-controls response schemas |
| Config endpoint | `apps/api/src/routes/public/config.ts` | Tells the web app whether it's a demo (and the demo accounts, only then) |
| Demo controls API | `apps/api/src/routes/staff/demo.ts` | List services; start/end a simulated outage (admin, audited, demo mode only) |
| Web | `admin/DemoControls.tsx`, `AdminLayout.tsx` (banner, nav), `SignIn.tsx`, `hooks/useAppConfig.ts` | The screens from the design |
| Web serving | `apps/api/src/plugins/web.ts` | The API serves `apps/web/dist`: one port in Docker and with `npm start` |
| Bundler | `scripts/build-server.mjs` | esbuild bundles for API, worker and seed, plus the runtime package list |
| Images | `docker/Dockerfile`, `docker-compose.yml`, `.dockerignore` | Targets `setup`, `app`, `worker`; compose profile `app` |
| One command | `scripts/demo.mjs` | Checks Docker and `.env`, builds, starts, waits, prints the URL and accounts |
| Lab checklist | `docs/lab-mode.md` | Every lab monitor's settings, `svc-status`, root CA, Discord |

## How the pieces fit together

### 1. `npm run demo`, start to finish

```
npm run demo (scripts/demo.mjs, plain Node: no npm install needed)
 ├─ docker info                 → is Docker Desktop running?
 ├─ .env missing? → setup-env   → random SESSION_SECRET + APP_ENCRYPTION_KEY
 └─ docker compose -p bayview-demo --profile app up -d --build --wait   (DB_PORT=5434)
      db      postgres:17, healthy when pg_isready
      setup   prisma migrate deploy → seed-demo.mjs → exits 0          (depends on db healthy)
      app     node apps/api/dist/server.mjs on :3000, healthy when /api/health is 200
                                                                         (depends on setup completed)
      worker  node apps/worker/dist/index.mjs                            (depends on app healthy)
 └─ GET /api/public/config → print the demo accounts, the URLs and the time taken
```

- **`depends_on` conditions do the ordering.** `service_completed_successfully` means the app never starts on a half-migrated database. The worker waits for a *healthy* app, so the demo's real HTTP check of the web UI passes on its first try.
- **`--wait`** makes `docker compose up` return only when everything is running and healthy, so the script can print "ready" truthfully.
- **Its own compose project (`-p bayview-demo`).** Same `docker-compose.yml`, but its own containers, network and volume (`bayview-demo_db-data`), and the database on host port 5434. So the demo can't touch the dev/lab database on 5433, and `npm run demo:down -- -v` only deletes demo data.
- **Secrets come from `.env` by interpolation** (`${SESSION_SECRET:-}`), never from the image. `.dockerignore` keeps `.env` out of the build context completely. That matters because `prisma.config.ts` loads `.env` if it finds one.
- **`DEMO_MODE: 'true'` is hard-coded in the `app` profile.** `.env` says `false` for local development, and interpolating it would quietly start a "demo" without demo controls.

### 2. The demo seed: plan in core-style pure code, write in one transaction

`buildDemoPlan({ now, timeZone })` returns plain data and touches no database, so it's unit tested (`packages/db/test/demoHistory.test.ts`):

- **Monitors:** 9 simulated monitors named like the real lab checks (2 + 2 + 1 + 1 + 3, as in the design). They run every 20 s with `failureProbability: 0`, so nothing fails at random and Discord stays quiet until someone presses *Simulate outage*.
- **Rollups:** 89 days of `DailyUptime` at 1,440 checks a day (the 60 s default). They dip only where an incident or a one-check blip says so.
- **Raw results:** every 5 minutes from local midnight yesterday until now. That's enough for the dashboard's 24 h uptime and sparklines to look alive straight away.
- **Yesterday is computed from those raw rows**, with the same sums the retention job's SQL makes. The status page lets raw counts win when a day has both (`mergeDayCounts`), and the worker's retention run at startup re-rolls yesterday, so they must agree, or the bar would change a minute after starting. A test checks they match.
- **Incidents use the real incident rules.** The planner calls `planMonitorDown`, `planRecovery` and `planResolve` from `packages/core`, the same functions the worker and API use. So "Automated: osTicket login page failing: …", "We're aware of a problem with Help Desk…" and "Help Desk has recovered…" are word for word what a live incident would say. One AUTO MAJOR (Help Desk, 5 days ago: inside the status page's 14 days), one AUTO MINOR (VPN, 1 of 3 monitors), one MANUAL (shared drives, which the checks couldn't see).
- **Seeded randomness is fixed** (a small mulberry32 PRNG with a fixed seed), so the same day always gives the same history and the tests are stable.

`seedDemo` then writes it all in **one transaction** and finally stores `demo.seededAt` in `AppSetting`. That marker makes every later run a no-op, so the `setup` container can run on every `npm run demo` without duplicating history or undoing what a reviewer did.

**The safety rule:** the demo accounts' passwords are printed on the sign-in page, so `seedDemo` throws unless `demoMode` is true. Pointing `db:seed:demo` at the lab database by mistake fails before writing anything (tested).

### 3. Simulate outage → incident, with no special path

```
Admin presses "Simulate outage" on Help Desk
 → POST /api/demo/services/:id/outage        (admin, CSRF header, Zod-checked id, audited)
 → set config.forcedOutage = true on the service's SIMULATED monitors only
   + remember when, in AppSetting "demo.outages"      (for "Outage simulated · 3 min")
 → NOTIFY config.changed                              (open dashboards refetch)
worker reloads config (≤ 10 s) → simulated driver now returns "Simulated outage"
 → 2 failures (20 s apart) → state machine: UP → DOWN → incident opens → Discord
"End outage" clears the flag → 2 successes → UP → incident → MONITORING
```

The demo controls only flip a config flag. Everything after that is the production path from Phases 2–4: scheduler, driver, state machine, incident service, notifier, SSE. That's why the demo proves something. Measured: the incident opened 31–37 s after the click, and Monitoring came about 32 s after *End outage*.

- **Routes exist only in demo mode.** `demoRoutes` is registered only when `DEMO_MODE=true`, so outside it `/api/demo/*` is a plain 404 (tested), not a 403 that hints something is there.
- **Real checks are never touched:** only `type: 'SIMULATED'` monitors are updated. A service with only real checks answers 409 ("can't simulate").
- **`GET /api/public/config`** returns `{ demoMode: false }` and nothing else outside demo mode. In demo mode it adds the accounts, and the sign-in page and the `npm run demo` output both read them from there (one source: `DEMO_ACCOUNTS` in shared).

### 4. One port: the API serves the web app

`webPlugin` registers `@fastify/static` for `apps/web/dist` plus a catch-all `GET /*`:

- a file that exists is served (files under `/assets` have hashed names, so they're cached for a year; everything else is `no-cache`);
- any other path outside `/api` gets `index.html`, and React Router picks the page (refreshing `/admin/incidents/123` works);
- `/api/...` paths that don't exist still get the JSON 404, never HTML.

`server.ts` turns it on only if `apps/web/dist/index.html` exists, so `npm run dev` (Vite on 5173) is unchanged. The path `../../web/dist` works both from `apps/api/src` (tsx) and `apps/api/dist` (the bundle), because both are two levels below `apps/`.

Helmet's CSP default includes `upgrade-insecure-requests`, which tells browsers to fetch every asset over HTTPS. The app is served over plain HTTP (localhost in the demo, the LAN in lab mode), so that would break it. It's switched off, and a test checks it stays off.

### 5. Small images: bundles plus only what they import

- `npm run build` = Vite build of the web app, then `scripts/build-server.mjs`. esbuild bundles each entry point (API, worker, demo seed) into one `.mjs`. Our own packages (`@bayview/*`, TypeScript source) are bundled in; every npm package stays an `import`.
- esbuild's **metafile** lists those imports. The script resolves each package's version **from the file that imports it**, walking up `node_modules` like Node does. That matters: the worker uses `p-limit` 7, while the hoisted copy at the root is 3. It writes `dist/runtime/package.json` (16 packages) and `dist/setup/package.json` (the Prisma CLI, pinned).
- The runtime image installs only that list. Installing the workspaces' production dependencies instead pulled in the Prisma CLI, TypeScript and React. `@prisma/client` names `prisma` as an optional peer and the lockfile resolves it, even with `--omit=dev --omit=peer`. App/worker images went from 835 MB to 493 MB (sharing every layer), and setup from 2.4 GB to 872 MB.
- `setup` = runtime + OpenSSL (Prisma's schema engine needs it) + the Prisma CLI in its own `/app/setup` folder with the schema and migrations. App and worker run as the non-root `node` user with `init: true` (it reaps the ping driver's child processes).

### Decisions made along the way

- **One Dockerfile with three targets** instead of PLAN's `app.Dockerfile` + `worker.Dockerfile`: they share every install and build step (approved before starting).
- **Separate compose project for the demo** (approved before starting), with `DB_PORT` so dev (5433) and demo (5434) can run side by side.
- **No `npm install` before `npm run demo`:** the demo script and `setup-env` use Node built-ins only, and everything else happens inside Docker. The README quick start is now two commands.
- **Real checks live under the hidden "Internal" service** (as in Phase 2), not a public "Bayview Status itself" service. The design's Demo controls row is there; the status page doesn't list it.
- **Simulated type in the monitor form** is now offered in demo mode (the Phase 3 note said the web app couldn't know until now).
- **Runtime dependencies resolve from semver ranges** inside the runtime image (no lockfile there); the direct packages are pinned to the exact versions the build used.

## Run and verify

**Demo mode (Docker):**

```powershell
npm run demo           # first run ~3 min to build; later runs ~30 s
```

1. Open **http://localhost:3000** signed out: green banner, full 90-day bars with a dip on Help Desk (5 days ago) and VPN (23 days ago), one past incident in the last 14 days.
2. **http://localhost:3000/admin**: the sign-in page shows both demo accounts. Sign in as the admin: the "Demo mode" banner and a **Demo controls** nav item appear. All 11 monitors turn UP within a minute, including *App database (TCP)* and *Web UI (HTTP)* under Internal.
3. **Demo controls → Simulate outage** on Help Desk. Within about 40 s: the dashboard turns red without a refresh, the incident opens (pinned, unacknowledged), the row shows "Outage simulated · 1 min · incident open", and the status page shows the outage within 30 s.
4. Acknowledge, post a public update, **End outage** → about 40 s later Monitoring with the system "has recovered" update → resolve with a root cause → the status page shows it as past.
5. **Audit log:** `demo.outage_started` / `demo.outage_ended` with your name. Sign in as the technician: no Demo controls in the nav; `/admin/demo` shows the 403 page.
6. `npm run demo:down` stops it (`-- -v` also deletes the demo data). Your dev database on 5433 is untouched throughout.

**Native production build (lab mode):** `npm run build`, then `npm start` serves the web app and the API on `API_PORT` (4000). Open http://localhost:4000.

**Tests:** `packages/db/test/demoHistory.test.ts` (the plan), `seedDemo.db.test.ts` (demo-mode guard, accounts, monitors, run-once), `apps/api/test/demo.db.test.ts` (404 outside demo mode, 403 for technicians, CSRF, simulate/end, audit), `web.test.ts` (static files, fallback, JSON 404s, CSP).

Verified on 15 Dec 2026:
- `npm run demo` from a fresh `git clone` (no `node_modules`, no `.env`) came up with the generated `.env` and all 11 monitors UP. A `--no-cache` image build took 141 s plus 41 s to healthy (base images were already pulled). The three containers use about 200 MB of RAM together.
- Simulate → incident in 31 s → MAJOR outage on the public API → End → Monitoring in 32 s, against the Docker stack.
- The sign-in and status pages were checked in headless Edge.

## Still open

- ~~**Lab hookup**~~ Done 16 Dec 2026: spike re-run (6/6 reachable from Windows and Docker, in `phase-0.md`), `svc-status` created, root CA exported, six lab monitors added and all green. What needed fixing: certutil's `-ca.cert` must be quoted in PowerShell; the Snipe-IT keyword is the site name "Bayview Assets"; OPNsense needed a WAN rule to answer ping.
- ~~**Discord**~~ Done 16 Dec 2026: server, `#it-alerts` and webhook created; "Send test message" arrived. `PUBLIC_BASE_URL` must match the address the app runs on, or alert links point to the wrong port.
- **Open questions answered (16 Dec 2026):** the AD domain is `bayview.internal`; OpenVPN uses UDP 1194, so there is no TCP 1194 monitor.
- **Browser click-through** of the demo controls and banner in a real browser (checked over HTTP and in headless Edge so far).
- **True cold start:** on a machine without the `node:24-slim` and `postgres:17-alpine` images, add their download time to the ~3 minutes measured.

## Self-check before Phase 7

1. Walk through `npm run demo`: what makes the app wait for migrations, and the worker wait for the app? Why does the worker need to wait?
2. Why does the demo run as a separate compose project, and what would go wrong if it used the dev `db` container?
3. Where do `SESSION_SECRET` and `APP_ENCRYPTION_KEY` come from inside the containers? Why can't they come from the image?
4. What stops the demo accounts from ending up in the lab database?
5. Press *Simulate outage*: which code is demo-only, and from which step on is it the normal production path?
6. Why must yesterday's seeded rollup equal what the retention job would compute from the seeded raw rows?
7. How does `GET /admin/incidents/123` end up showing the React page, while `GET /api/nope` returns JSON?
8. Why does the runtime image install from `dist/runtime/package.json` instead of the repo's lockfile? What was the p-limit trap?
