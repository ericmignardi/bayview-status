# Phase 5 notes: public status page and retention

> Drafted with Claude Code at the end of Phase 5 (15 Dec 2026). PLAN.md asks for these notes in my own words, so the self-check questions at the end are for me to answer before Phase 6.

## What Phase 5 delivered

Bayview staff can open `/` without signing in and see whether something is down, and the worker now keeps the database small. Stories: **US-16, US-17, US-20**. 583 tests in total; `packages/core` coverage is 97.9% of statements.

| Piece | Where | What it does |
|---|---|---|
| Public schemas | `packages/shared/src/publicStatus.ts` | Strict response shapes: the only fields allowed out |
| Local days | `packages/core/src/time/localDay.ts` | "Which Toronto calendar day is this moment on?", plus day maths |
| Uptime bars | `packages/core/src/uptime/uptimeBars.ts` | 90 day buckets, colour per day, % over the window, monitors added together |
| Banner rule | `packages/core/src/status/overallStatus.ts` | Operational / partial / major / "coming soon" |
| Retention schedule | `packages/core/src/retention/retention.ts` | Is a run due? Which day is the cut-off? |
| Retention job | `apps/worker/src/jobs/retention.ts` | Roll up, purge, record the run; checks every 5 min |
| Public API | `apps/api/src/routes/public/status.ts`, `incidents.ts`, `lib/publicDto.ts` | `GET /api/public/status`, `GET /api/public/incidents/:id` |
| Leak test | `apps/api/test/publicFixtures.ts` + `public*.db.test.ts` | Fails if anything internal shows up in a public response |
| Pages | `apps/web/src/public/StatusPage.tsx`, `PublicIncidentPage.tsx`, `PublicLayout.tsx`, `components/UptimeBar.tsx` | The screens from the design |

## How the pieces fit together

### 1. One day, two sources: rollups and raw results

The 90-day bar needs a number per day. Two tables can give it:

- **`CheckResult`** (raw): one row per check. Exact, but large: 50 monitors at 20 s is 216,000 rows a day. Only kept for `RETENTION_DAYS` (14).
- **`DailyUptime`** (rollup): one row per monitor per day with `totalChecks`, `okChecks`, `avgLatencyMs`. Tiny, kept forever.

The retention job turns raw into rollups every night. The status page reads **rollups for older days** and **raw results only for days not rolled up yet**, normally just today. It finds that boundary with `latestRollupDay`: raw results are read from the day after the newest rollup. That's what keeps the endpoint fast (about 25 ms on my laptop; the PRD asks for under 200 ms).

When both exist for the same day, `mergeDayCounts` lets the raw counts win (they're what the rollup was made from).

```
Today = Dec 15 (Toronto)            ◄─ 90 days ─►
Sep 17 … Dec 14   DailyUptime rows   (rollups)
Dec 15            CheckResult rows   (raw, grouped by Toronto day in SQL)
```

### 2. Why "day" means a Toronto day

Before this phase, a day was a UTC day. An outage at 8 PM in Hamilton is already the next day in UTC, so the bar would have put it on the wrong segment. Now every "day" is a calendar day in `TZ` (America/Toronto):

- In SQL: `("checkedAt" AT TIME ZONE 'America/Toronto')::date`. To filter from a local midnight: `('2026-12-01'::date)::timestamp AT TIME ZONE 'America/Toronto'` is the exact instant Dec 1 starts in Toronto, so the index on `checkedAt` still works. Postgres handles daylight saving.
- In TypeScript: `localDay(date, tz)` uses `Intl.DateTimeFormat`. Days are `"YYYY-MM-DD"` strings, so comparing them is plain string comparison, and `addDays` never has to think about 23- or 25-hour days.

The staff monitor page's 30-day uptime switched to the same days, so staff and public numbers agree.

### 3. The retention job

```
every 5 minutes (and once at startup):
  last run (AppSetting "retention.lastRunAt") before the latest 02:00 local?  → run
run, in ONE transaction:
  1. INSERT INTO DailyUptime … SELECT per monitor per Toronto day, for every complete day (before today)
     ON CONFLICT DO UPDATE  ← running twice gives the same numbers
  2. DELETE FROM CheckResult WHERE before the cut-off day (today − RETENTION_DAYS)
  3. write { at, cutoffDay, rolledUpDays, purgedResults } to AppSetting
```

- **Nothing is deleted without its rollup:** the cut-off is always older than "complete days", and both statements are in the same transaction. If the delete fails, the rollup is rolled back too, and the next check tries again.
- **"On startup if missed":** `isRetentionDue` compares *which night* the last run belongs to with *which night* it is now (a moment before 02:00 belongs to the previous night). If the laptop was off at 02:00, the first check after startup sees an older night and runs.
- **Average latency** counts successful checks only, like the sparkline, so a 10 s timeout doesn't hide a day of 20 ms answers.
- **Paused monitors need no special case:** no checks run while paused, so those hours add nothing to the day's counts.

### 4. The public/staff split (two lines of defence)

The PRD says public pages must never show hostnames, IPs, monitor names or raw errors. There are two separate guards:

1. **The query never loads it.** `publicDto.ts` uses Prisma `select`s with only safe columns: public updates only (`where: { isPublic: true }`), no author, no root cause, no source, only public services (`where: { service: { isPublic: true } }`). An incident that touches no public service gives a 404, exactly like one that doesn't exist.
2. **The response is checked on the way out.** Every public schema is a `z.strictObject`, and both routes call `schema.parse(body)` before returning. If someone later adds a field to a mapper by mistake, the request fails with a 500 instead of leaking.

The **leak test** (`publicFixtures.ts`) seeds a database full of things that must stay internal: `dc01.bayview.local`, `10.10.10.5`, `ECONNREFUSED`, a monitor called "LDAPS bind on DC01", an "Automated:" internal update, a staff name, a root cause, a hidden service and an incident on it. It then searches every public response for those strings and for keys such as `monitors`, `config`, `rootCause` and `author`. I checked that the test bites: when the `isPublic` filter is removed, 4 tests fail.

### 5. The page

- `usePublicStatus` is a TanStack Query with `refetchInterval: 30_000`, so a new incident or public update appears within 30 s (US-12, US-16). There's no SSE here: the SSE stream is staff-only and needs a session.
- **Banner** (`overallStatus`): major if an open incident is MAJOR or every service with data is down; partial if anything is down or any incident is open; "Status coming soon" before the first results. Incidents in **Monitoring** don't count: their service has recovered.
- **Uptime bar:** one `<button>` per day inside `role="group"`. Only one segment is in the tab order; the arrow keys and Home/End move between days. The tooltip text is also the segment's accessible name ("Sep 17 · 99.96% uptime"). Status is never shown by colour alone: the badge has an icon and text, the bar has a text summary, and "no data" days are outlines.
- **Phones:** under 600 px the bar shows the last 30 days with the 30-day %, as in the design (90 segments at 360 px would be under 2 px each). The API sends both percentages, because a correct 30-day % can't be worked out from daily percentages: days have different numbers of checks.
- **API down:** "Status temporarily unavailable", with "Try again now" and a countdown to the next automatic try.

### Decisions made along the way

- **Toronto days** for rollups and bars (decided at the start of the phase).
- **`uptime30d` added to the public shape** for the phone bar (see above).
- **A service's uptime** = all its monitors' checks added together (passed ÷ total). Disabled monitors' *history* still counts; their current state doesn't affect the service status (same rule as the dashboard).
- **Past incidents** = public incidents that *started* on one of the last 14 Toronto days, grouped by that day, today first.
- **Left out:** the design's theme-toggle button (light/dark follows the system, like the staff app), the help-line number on the "unavailable" screen (there's no setting for it, so it says "contact the IT help desk"), and the "Outage · 4 h 2 min" line in bar tooltips (rollups don't record downtime, only check counts; guessing it would be misleading).

## Run and verify

```powershell
npm run db:up
npm run db:seed        # the Bayview services, if your dev database doesn't have them yet
npm run dev
```

1. Open **http://localhost:5173/** in a private window (signed out). With no results yet the banner says "Status coming soon" and the bars are outlines.
2. Sign in at `/admin`, add a monitor to a **public** service (e.g. Help Desk → HTTP `http://127.0.0.1:8089`) and run `npm run target`. Within a minute the service shows Operational and today's segment turns green.
3. Stop the target. After two failures an incident opens; within 30 s the status page shows **Partial/Major outage** and the incident card. Post a public update in the staff app; it appears within 30 s. Post an internal note; it never appears.
4. Click the incident title → the public incident page. Check: no monitor name, URL or error anywhere, on the page or in the `GET /api/public/status` response (DevTools → Network).
5. Keyboard: Tab to a bar, then ←/→, Home/End; each day's tooltip shows. Narrow the window under 600 px: 30 days.
6. Stop the API: "Status temporarily unavailable" with a countdown; start it again and the page comes back on its own.
7. **Retention:** `npm run retention:once` prints what it did. To see it work on old data, check `SELECT min("checkedAt") FROM "CheckResult"` and `SELECT * FROM "DailyUptime" ORDER BY day DESC` before and after; the worker logs `retention job finished` at startup and after 02:00.
8. `npm test`: `apps/api/test/publicStatus.db.test.ts` and `publicIncidents.db.test.ts` are the leak tests; `apps/worker/test/retention.db.test.ts` checks the Toronto-midnight boundary and that a second run changes nothing.

Verified on 15 Dec 2026 (throwaway database, headless Edge, signed out): desktop at 1280 px and phone at a true 360 px match the design (partial outage, one active incident, three past incidents); active, resolved and not-found incident pages; the "unavailable" state with the API stopped; no internal strings in the response. `retention:once` rolled up 10 monitor-days and purged the 300 rows older than Dec 1, keeping yesterday's and today's.

## Still open

- **Browser click-through** in a real browser, plus a keyboard and screen-reader pass of the uptime bar. The Chrome extension wasn't connected, so the checks used headless Edge screenshots.
- **Live "outage → status page within 30 s"** with the worker running. Step 3 above; the Demo controls' *Simulate outage* comes in Phase 6.
- Earlier items: real Discord webhook (Phase 4) and re-running the lab spike before Phase 6 (Phase 0).

## Self-check before Phase 6

1. Where does the status page get a day's number from: `DailyUptime` or `CheckResult`? How does it decide, and why does that keep it under 200 ms?
2. An outage happens at 9 PM on Dec 14 in Hamilton. Which segment shows it, and which SQL expression makes that true?
3. Walk through one retention run. Why can't it delete raw results that haven't been rolled up?
4. The laptop is asleep at 02:00 and wakes at 9 AM. When does the job run, and how does it know?
5. Name the two guards that keep internal details off the public page. What happens if a developer adds `rootCause` to `toPublicIncidentSummary` by mistake?
6. Why is the banner "operational" while an incident is in Monitoring?
7. Why does the API send `uptime30d` instead of letting the phone average the last 30 daily percentages?
8. How does the uptime bar work with only a keyboard, and what does a screen reader hear?
