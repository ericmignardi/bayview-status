# DESIGN-PROMPT: Bayview Status

Paste everything inside the box below into a new Claude Design conversation, then upload the attachments listed at the end.

---

```
Design the UI for "Bayview Status", a web app with two parts:
1. A PUBLIC STATUS PAGE that employees of a small manufacturer open to see whether
   company IT systems are working.
2. A STAFF APP (/admin) where IT technicians watch live service checks and work
   incidents from "something broke" to "resolved with a root cause".

PRODUCT CONTEXT
- Fictional client: Bayview Precision Fabrication, a ~80-person metal fabrication
  shop in Hamilton, Ontario. Small IT team (1–3 people).
- It monitors: DNS and sign-in (domain controller), the help desk (osTicket), asset
  management (Snipe-IT), and remote access (VPN firewall).
- Core workflow: a check fails twice → service shows "Outage" → incident opens
  automatically → Discord alert → technician acknowledges, posts updates (public or
  internal) → service recovers → incident moves to "Monitoring" → technician resolves
  it with a required root-cause note.
- Two kinds of things: SERVICES (what staff understand, e.g. "Sign-in & Accounts")
  contain MONITORS (technical checks, e.g. "LDAPS bind on DC01"). Staff only ever see
  services; the public page must never show hostnames, IPs or error messages.

USERS
- Bayview employees (shop floor, office, engineering): not technical, often on a
  phone, want a yes/no answer in 2 seconds and plain-language updates.
- IT Technician: signs in, lives on the dashboard, needs density and speed, reads
  technical detail (latency, error messages, cert expiry).
- IT Admin: same as technician plus configuration (monitors, services, users,
  notifications, audit log).

BRAND AND TONE
- Calm, trustworthy, utilitarian, with a subtle industrial feel that suits a fabrication
  company: slate/steel neutrals, one steel-blue accent, generous whitespace on the
  public page, denser layout in the staff app. No playful illustrations; no gradients.
- Status colours: green = Operational/Up, amber = Partial outage / cert expiring /
  Monitoring, red = Outage/Down, grey = Paused/No data/Pending, blue = Investigating /
  Identified. EVERY status must also have an icon and a text label (never colour alone).
- Type: Inter for UI; JetBrains Mono for technical values (latency, hosts, timestamps
  in tables, error messages).
- Light and dark themes for both parts. Public page defaults to the system setting.
- Wordmark: simple text logo "Bayview Status" with a small status-dot or steel-beam
  mark. Don't imitate any real company's branding.
- Copy voice on the public page: short, plain, reassuring ("We're aware of a problem
  with the Help Desk and are investigating."). Staff app: terse and precise.

SCREENS (design each with the listed states)

PUBLIC
1. Status page (/)
   - Overall banner: "All systems operational" / "Partial outage" / "Major outage".
   - Active incidents section (only when there are any): title, affected services,
     current status, latest public update, time.
   - Service groups (e.g. Office Systems, Sign-in & Accounts, Help Desk, Remote Access)
     → services with current status and a 90-day uptime bar (one thin segment per day,
     colour by uptime, tooltip with date + uptime %, "No data" segments), plus
     "99.94% uptime" summary.
   - Past incidents (last 14 days), grouped by day; "No incidents" days shown.
   - Footer: "Last updated 2:14 PM · refreshes automatically".
   - States: all operational; partial outage with one active incident; major outage;
     first run with no data yet; API unreachable ("Status temporarily unavailable").
   - Must work at 360 px wide (phone) and on desktop.
2. Public incident page: title, impact, affected services, status, timeline of public
   updates (newest first) with timestamps. States: active, resolved.

STAFF APP (/admin), with a left sidebar: Dashboard, Incidents, Monitors, Services,
Notifications, Users, Audit log, Demo controls (demo mode only)
3. Sign in: email, password, error state ("Email or password is incorrect"),
   rate-limited state, demo-mode variant that shows demo credentials in a callout.
4. Dashboard: pinned strip of unacknowledged incidents (with Acknowledge button);
   monitors grouped by service in a dense table/list: status badge, name, type chip
   (HTTP/TCP/DNS/LDAP/Ping), last check ("12 s ago"), latency, 24 h uptime %, latency
   sparkline. States: all up; one service down; "Checker offline: last heartbeat
   4 min ago" warning banner; empty ("No monitors yet": Add monitor button for admins);
   loading skeleton; a row flashing subtly when it updates live (respect reduced motion).
5. Monitor detail: header with status, type, target (monospace), Pause/Resume, Edit,
   Delete; uptime cards (24 h / 7 d / 30 d); latency line chart with 24 h / 7 d toggle and
   markers where status changed; certificate card ("Expires in 23 days", amber ≤30,
   red ≤7) for HTTPS/LDAPS; table of last 50 checks (time, result, latency, message).
   States: healthy, currently down (error message prominent), paused, no data yet.
6. Monitor form (create/edit): name, service, type selector that changes the fields
   (HTTP: URL, method, expected codes, keyword, verify TLS, CA cert upload; TCP: host,
   port; DNS: record name, type, DNS server, expected value; LDAP: URL, bind DN,
   password, search base/filter, servername, CA cert; Ping: host), then interval,
   timeout, failure/recovery thresholds. Saved secrets show "•••• saved, leave blank
   to keep". "Test now" button with a result panel (OK/Failed, latency, message,
   details like resolved IPs or cert expiry). States: inline validation errors, test
   running, test passed, test failed.
7. Delete monitor dialog: type the monitor name to confirm.
8. Incidents list: tabs Open / Resolved; rows show title, services, impact (Minor/Major),
   status, source (Auto/Manual), started, duration, acknowledged-by. Unacknowledged
   rows clearly highlighted. "New incident" button. Empty state for each tab.
9. Incident detail: header (title, status, impact, services, started, MTTA/MTTR when
   available); actions: Acknowledge, Post update, Resolve. Timeline mixing system
   updates ("Automated: LDAPS bind on DC01 failing: connect ETIMEDOUT"), public
   updates and internal notes, each clearly labelled Public / Internal / System.
   Update composer: message, new status, Public/Internal toggle (Public default, with a
   hint that public updates also go to Discord). Resolve dialog: required root-cause
   note (min 20 chars, counter), optional public closing message. Resolved read-only
   state with root cause shown.
10. New manual incident: pick services (multi-select), title, impact, first public
    update.
11. Services & groups: groups as sections, services as rows with drag handle to reorder,
    public/hidden toggle, monitor count; add/edit drawer; blocked-delete message
    ("Move or delete this service's 3 monitors first").
12. Notifications: Discord channel card (name, webhook saved/masked, enabled toggle,
    "Send test message" with success/failure feedback); recent delivery log (time,
    event, OK/failed, error).
13. Users (admin): table (name, email, role, active, last sign-in); add user drawer;
    disable/enable; reset password. Technician sees a 403 "Admins only" state.
14. Audit log (admin): filterable table (time, user, action, entity, details expand),
    pagination, empty state.
15. Demo controls (admin, demo mode): explanation card plus one row per service with
    "Simulate outage" / "End outage" and its current state. A persistent
    "Demo mode" banner appears across the staff app in demo mode.

COMPONENTS TO DEFINE
Status badge (Up/Down/Pending/Paused; Operational/Partial/Major outage; incident
statuses Investigating/Identified/Monitoring/Resolved), type chip, 90-day uptime bar
with tooltip, sparkline, uptime stat card, certificate expiry badge, incident timeline
item (Public/Internal/System variants), update composer, data table with sticky header,
empty state, error state, loading skeleton, toast, confirm dialog, drawer form,
sidebar navigation, top banner (warning/demo).

ACCESSIBILITY (WCAG 2.1 AA)
- Contrast ≥ 4.5:1 for text, ≥ 3:1 for UI components and chart marks, in both themes.
- Status always = icon + text + colour.
- Full keyboard navigation; visible focus rings; logical tab order; dialogs trap focus.
- Uptime bar segments and chart points have text alternatives (tooltip content
  reachable by keyboard; an accessible summary like "90-day uptime 99.94%, 2 days
  with outages").
- Live updates use polite announcements and never move focus.
- Touch targets ≥ 44 px on the public page; respects prefers-reduced-motion.

DELIVERABLES
Design the public status page (desktop + phone, light + dark) and the staff
Dashboard, Monitor detail, Monitor form and Incident detail first, at full fidelity
with realistic Bayview data. Then the remaining screens. Show the key states listed
above. Use realistic sample data: services "Sign-in & Accounts", "Network & DNS",
"Help Desk", "Asset Management", "Remote Access (VPN)"; monitors such as
"DNS on DC01", "LDAPS bind on DC01", "osTicket web", "Snipe-IT web", "FW01 WAN ping",
"OPNsense web UI"; technicians "Eric M." and "Jordan P."; times in Eastern Time.
```

---

## Attachments to upload to the Claude Design conversation

- [ ] **`PRD.md`.** It gives Claude Design the exact user stories, statuses and acceptance criteria, so the screens show the right fields, states and rules (for example, the 20-character root-cause minimum, or that public pages hide internal detail).
- [ ] **Your lab topology diagram** (from the Remote-Access VPN lab or Help Desk-in-a-Box README). Realistic service and machine names make the sample data believable and consistent with your other repos.
- [ ] **2–3 screenshots of real public status pages you like** (for example, a large software company's status page and an Uptime Kuma status page). These are references for the layout of the banner, uptime bars and incident history. Say "layout reference only, don't copy branding".
- [ ] **1–2 screenshots of a dense admin dashboard you like** (for example, your own osTicket or Snipe-IT staff view, or a developer tool you use). This helps set how dense the staff app should be compared with the airier public page.
- [ ] **A screenshot of a Discord alert** (after Phase 4, optional). This keeps the alert colours and status wording the same as the web app.

Skip the outage-drill write-ups, code and the README; they don't affect the visual design.
