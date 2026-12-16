# Outage drills

Real failures caused on purpose in the Bayview lab, each written up like a help desk
ticket: what broke, how fast Bayview Status noticed, how IT worked it, and what would stop
it happening again. They are the evidence that the monitoring works on real systems, not
only on the demo's simulated ones.

Five drills were planned; **three were run** on 16 Dec 2026 (01, 02 and 05). DRILL-03 and
DRILL-04 are kept as ready-to-run procedures, with their expected results, but no results.

| Drill | Failure | What it shows | Status |
|---|---|---|---|
| [DRILL-01](DRILL-01-dns-service-stopped.md) | DNS Server service stopped on DC01 | DNS check fails while the server itself is still up | ✅ 16 Dec 2026: detected in 1 min 45 s |
| [DRILL-02](DRILL-02-osticket-container-stopped.md) | osTicket container stopped | Keyword HTTP check, help desk outage on the status page | ✅ 16 Dec 2026: detected in 1 min 38 s |
| [DRILL-03](DRILL-03-openvpn-disabled.md) | OpenVPN server disabled on FW01 | What the checks can and can't see on a firewall | Procedure only (not run) |
| [DRILL-04](DRILL-04-ldaps-bind-failure.md) | LDAPS: wrong password, then wrong CA | A bind failure and a TLS failure look different in the check details | Procedure only (not run) |
| [DRILL-05](DRILL-05-dc01-powered-off.md) | DC01 powered off | Alert storm: several incidents at once, and why correlation is v2 feature #1 | ✅ 16 Dec 2026: 2 incidents, ~8 alerts for one failure |

## How to run a drill

1. **Start from green.** Every lab monitor is UP and there is no open incident
   ([`../lab-mode.md`](../lab-mode.md)). Discord #it-alerts is open on your phone or a
   second screen.
2. **Note the time** you break it (to the second: `Get-Date -Format HH:mm:ss`).
3. **Break it** with the drill's steps.
4. **Wait for the alert.** Don't look at the dashboard first. Note when Discord pinged you.
5. **Work it as the on-call technician:** open the incident from the Discord link,
   acknowledge it, post a public update in plain language, look at the check details to
   find the cause.
6. **Fix it** and note the time. Watch the incident move to **Monitoring** by itself.
7. **Resolve it** with the root cause and a public closing message.
8. **Take the screenshots** (below) and fill in the write-up the same day.

With the default settings (60 s interval, DOWN after 2 failed checks) detection should take
between 1 and 2 minutes (the first failed check, then the one that confirms it).

## Screenshots to take

Save them in `docs/drills/img/` as `drill-0N-<what>.png`:

- `discord`: the alert in #it-alerts
- `dashboard`: the dashboard with the incident pinned
- `check-details`: the failed check's details on the monitor page (the evidence for the root cause)
- `status-page`: the public status page during the outage
- `incident`: the resolved incident with its timeline, MTTA and MTTR

## Write-up template

Every drill file uses these sections, in this order:

1. **Symptom:** what a Bayview employee would notice.
2. **Detection:** the time it broke, the time the monitor went DOWN, the detection time.
3. **Alert:** what Discord said and when.
4. **Triage:** what the check details showed, and what you ruled out.
5. **Root cause:** one or two sentences.
6. **Fix:** what you did, with the commands.
7. **MTTA / MTTR:** from the incident page.
8. **Prevention:** what would stop it happening, or make it faster to fix.
