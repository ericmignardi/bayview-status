# Phase 7 notes: end-to-end tests, polish and drills

> Drafted with Claude Code on 15 Dec 2026, when everything in Phase 7 that doesn't need the
> lab was finished. The five outage drills need the VMs running, so they are listed under
> "Still open". PLAN.md asks for these notes in my own words, so the self-check questions at
> the end are for me to answer.

## What Phase 7 delivered (so far)

Proof that the app works, and the material a reviewer reads without running it: Playwright
tests of the main workflow, role limits, the public data boundary and accessibility, all
running in CI against the real Docker demo; a security review; README screenshots and a GIF;
an architecture document; and ready-to-run drill guides.

| Piece | Where | What it does |
|---|---|---|
| E2E setup | `e2e/playwright.config.ts`, `e2e/global-setup.ts`, `e2e/helpers.ts` | Checks demo mode is up, signs in once per role and saves the sessions |
| Outage workflow test | `e2e/tests/outage-workflow.spec.ts` | Simulate → incident → acknowledge → update → recover → resolve, staff and public sides |
| Roles test | `e2e/tests/roles.spec.ts` | Demo accounts shown, generic sign-in error, technician blocked from Users (page and API) |
| Public boundary test | `e2e/tests/status-page.spec.ts` | No hostnames, IPs or monitor names on public pages, API responses or any public incident |
| Accessibility test | `e2e/tests/accessibility.spec.ts` | axe WCAG 2.1 AA in light and dark on every screen, keyboard paths, reduced motion |
| CI | `.github/workflows/ci.yml` (`e2e` job) | `npm run demo` in the runner, then the Playwright suite; report uploaded on failure |
| Accessibility fixes | `apps/web/src/styles/design.css`, `PublicLayout.tsx`, `SignIn.tsx`, `LatencyChart.tsx` | Underlined inline links, a logo link named by its text, a sign-in `h1`, chart out of the tab order |
| Security review | `docs/security-review.md` | Results of the redaction, header, rate-limit and audit checks |
| README visuals | `e2e/capture/`, `e2e/capture.config.ts`, `docs/screenshots/` | One Playwright run takes the screenshots and builds the GIF |
| Architecture | `docs/architecture.md` | Diagrams (system, one check, incident states) and the reasons |
| Drills | `docs/drills/README.md`, `DRILL-01` to `DRILL-05` | How to run each drill, what to expect, and the write-up template |

## How the pieces fit together

### 1. The end-to-end tests run against the real thing

The tests don't start the app themselves. They expect `npm run demo` to be running (they
fail fast with that message if it isn't), so they test the same Docker images a reviewer
gets. CI does exactly that: the `e2e` job runs `npm run demo`, then `npm run test:e2e`.

Two details matter:

- **Sign-in is rate-limited** (5 attempts a minute per IP, US-01), so the tests can't all
  sign in through the form. `global-setup.ts` signs in once per role through the API and
  saves the cookies; tests load them with `storageState`. Only the two tests about the
  sign-in form itself (wrong password, admin sign-in) use the form.
- **One worker, real timings.** The tests share one demo database and the outage test waits
  for real checks (2 failures to open, 2 passes to recover), so they run one at a time and
  the outage test allows up to 2 minutes per wait. The outage test uses Asset Management so
  it never collides with someone trying Help Desk by hand.

### 2. Accessibility: what axe found

axe checks every screen in light and dark mode, which includes colour contrast. It found
three real problems, now fixed:

1. **Links told apart by colour only** (WCAG 1.4.1): the footer "IT staff sign-in" link and
   the demo banner's "Demo controls" link. Links inside running text are now underlined.
2. **Logo link name didn't match its visible text** (WCAG 2.5.3): it had an `aria-label`
   ("Bayview Status home") different from what it shows. The label is gone; the text names it.
3. **A focusable element inside `aria-hidden`**: Recharts 3 makes its chart focusable by
   default, but the chart is hidden from assistive tech because "View as table" holds the
   same numbers. `accessibilityLayer={false}` takes it out of the tab order.

The sign-in page also got a visually hidden `h1`, so every page has a main heading.

What axe can't see is tested by hand-written checks: the uptime bar is one tab stop moved
with arrow keys (roving tabindex), focus rings are visible, the incident form works from
the keyboard, and `prefers-reduced-motion` stops animations and transitions.

### 3. Security: checking the running app, not only the code

The unit tests already prove that the redaction paths censor secrets. The review also
checked the running demo: it sent marker values (a wrong password, a fake Discord webhook
token) through the API, then searched every container log line for them, and for the
session cookie value. Nothing matched. Headers, the rate limit and `npm audit` were checked
the same way. Details in `docs/security-review.md`.

### 4. Screenshots that can be regenerated

`npm run capture -w @bayview/e2e` drives the demo through the Help Desk outage story and
saves the README screenshots on the way. Each step is also captured as a frame with a
caption bar, and `e2e/capture/gif.ts` encodes the frames into a GIF with two small pure-JS
packages (`gifenc`, `pngjs`), so no ffmpeg is needed. It has its own Playwright config, so
it never runs as part of the test suite.

### Decisions made along the way

- **Playwright uses the Edge that ships with Windows locally** (`channel: 'msedge'`), so no
  browser download; CI installs Chromium.
- **The drill guides are written before the drills**, with the expected result for each, so
  running a drill is also a test of whether the expectation was right. DRILL-03 may show a
  blind spot (an OpenVPN server on UDP can't be checked with TCP); if so, that's the finding.
- **No screenshot of the monitor detail page in the README:** in the demo its 24 h chart
  shows a jump where seeded history meets live data, which would need explaining.

## Run and verify

```powershell
npm run demo                       # the tests need demo mode running
npm run test:e2e                   # 19 tests, about 2.5 minutes
npm run capture -w @bayview/e2e    # regenerate docs/screenshots (optional)
npm test                           # 628 unit + database tests (needs npm run db:up)
npm audit
```

On 15 Dec 2026: 15 end-to-end tests passed locally and in CI; 624 unit and database tests
passed; `npm audit` found 0 vulnerabilities.

On 16 Dec 2026, after the PRD audit: the missing tests were added (every admin route refuses
technicians; monitor delete removes events and rollups and is audited; Test now and manual
incidents leave monitor status alone; the empty dashboard and "Checker offline" banner for both
roles). 19 end-to-end and 628 unit and database tests pass.

## Still open

- ~~**The drills**~~ Done 16 Dec 2026, cut to three: DRILL-01 (DNS service stopped, detected
  in 1 min 45 s), DRILL-02 (osTicket stopped, 1 min 38 s) and DRILL-05 (DC01 off: two incidents
  16 s apart, about 8 alerts for one failure). DRILL-03 and 04 stay as procedures. Findings:
  `PUBLIC_BASE_URL` was still the Docker default, so the first alert link pointed to port 3000;
  and the alert storm is real, which is the case for correlation in v2.
- ~~**Phase 6 lab items**~~ Done 16 Dec 2026: spike re-run, lab monitors green, Discord webhook working.
- **Open questions answered (16 Dec 2026):** the AD domain is `bayview.internal`; OpenVPN uses
  UDP, so DRILL-03 is expected to show the VPN blind spot.

## Self-check

1. Why does `global-setup.ts` sign in through the API instead of letting every test use the form?
2. The tests run against Docker images, not `npm run dev`. What could break in the images that dev mode would never show?
3. Why is "colour only" a problem for links, and why isn't it a problem for the navigation links?
4. The chart is `aria-hidden`. Where does a screen-reader user get the same information?
5. Why grep the container logs for marker values, when the redaction paths are already unit-tested?
6. In DRILL-05, why does one dead server produce two incidents, and what would correlation change?
