# DRILL-01: DNS Server service stopped on DC01

**Scenario:** the DNS Server service on DC01 stops (a bad update, someone stopping the wrong
service). DC01 itself stays up, so a ping would still pass.

**What it tests:** the DNS check asks DC01 a real question (`dc01.bayview.internal` A record),
so it catches a dead service on a live server.

## Break it

On DC01, in an elevated PowerShell:

```powershell
Get-Date -Format HH:mm:ss
Stop-Service -Name DNS
```

## Restore

```powershell
Start-Service -Name DNS
Get-Date -Format HH:mm:ss
```

## Expected

- **DNS dc01.bayview.internal on DC01** goes DOWN after 2 failed checks (the query times out or
  is refused). **Network & DNS** becomes an outage and an AUTO incident opens with a Discord alert.
- The LDAPS check stays UP: it connects by IP, so it doesn't need DNS.
- After `Start-Service`, 2 passing checks move the incident to Monitoring by itself.

## Write-up

> Run on 16 Dec 2026 in the lab, with Bayview Status running natively on Windows (60 s
> interval, DOWN after 2 failures, UP after 2 passes) and alerts going to Discord #it-alerts.

| Moment | Time (ET) |
|---|---|
| Broken (`Stop-Service DNS`) | 07:06:10 |
| Monitor DOWN, incident opened | 07:07:55 |
| Discord alert received | 07:07 |
| Acknowledged | 07:16:20 |
| Public update ("Identified") | 07:18 |
| Fixed (`Start-Service DNS`) | 07:23:52 |
| Back to Monitoring (automatic) | 07:25 |
| Resolved | 07:28:09 |

### Symptom

Staff would see office systems failing to connect by name, or connecting slowly: anything
that looks up a name on DC01 gets no answer. Anything that connects by IP keeps working, so
it looks like a partial, confusing outage rather than "the server is down".

### Detection

**1 min 45 s** from breaking it to the incident opening (07:06:10 → 07:07:55). That is inside
the PRD target of 2 intervals plus 10 s (about 2 min 10 s here).

**DNS dc01.bayview.internal on DC01** went DOWN after its second failed check. Each check
took about 5 s before timing out, so the dashboard showed a latency of 5.02 s.
**LDAPS bind on DC01 stayed UP** the whole time. It connects to DC01 by IP and doesn't need
DNS, which also proved DC01 itself was still running.

![Dashboard during the outage](img/drill-01-dashboard.png)

### Alert

The Discord alert arrived in the same minute the incident opened (07:07). It named the
service, the status (Investigating), the impact (Major outage) and linked to the incident.
Discord then received each later public update: Identified, Monitoring and Resolved.

![Discord alert](img/drill-01-discord.png)

**Finding:** the alert's link pointed to `http://localhost:3000` (the Docker demo's address)
instead of the lab app on port 4000, because `PUBLIC_BASE_URL` in `.env` was still the
default. Fixed after the drill by setting `PUBLIC_BASE_URL=http://localhost:4000` and
restarting the app.

The public status page showed **Major outage** with the plain-language update, and no
hostname, IP or error text:

![Public status page during the outage](img/drill-01-status-page.png)

### Triage

The incident's internal system update gave the error straight away:
`Automated: DNS dc01.bayview.internal on DC01 failing: DNS query timed out (ETIMEOUT)`.

- **A timeout, not "refused" or "not found":** DC01 got the query but nothing answered on
  port 53. A missing record would have come back as ENOTFOUND, which is a real answer.
- **LDAPS still up:** DC01 was running and reachable, so this was not a VM, network or
  firewall problem. It pointed at the DNS service itself.
- **Confirmed on DC01:** `Get-Service DNS` showed **Stopped**.

![Failed checks on the monitor page](img/drill-01-check-details.png)

### Root cause

The DNS Server service on DC01 was stopped (the drill: `Stop-Service -Name DNS`). DC01 and
its other services kept running, so only name lookups failed.

### Fix

```powershell
Start-Service -Name DNS
Get-Service DNS   # Running
```

The check passed twice in a row and the incident moved to **Monitoring** by itself about
1 minute after the fix (07:23:52 → 07:25), with the public update "Network & DNS has
recovered. We're monitoring to make sure it stays stable." It was resolved at 07:28:09 with
the root cause (internal) and a closing message for staff. The public incident page shows the
closing message and leaves out the root cause.

### MTTA / MTTR

| MTTA | MTTR |
|---|---|
| 8 min 25 s | 20 min 14 s |

Both are measured from the incident opening (07:07:55). They include the time spent
documenting the drill step by step (screenshots, reading each screen), so a real response
would be faster. The fix itself took seconds once the cause was confirmed; the system then
took about a minute to confirm recovery.

![Resolved incident with its timeline](img/drill-01-incident.png)

### Prevention

- **Restart the service automatically:** Services → DNS Server → **Recovery** tab → "Restart
  the Service" on first and second failure. That covers a crash (though not someone stopping
  it on purpose, as in this drill).
- **A second DNS server:** a second domain controller running DNS, listed as secondary DNS
  in DHCP, so a single stopped service doesn't stop name lookups.
- **Keep the check:** the DNS monitor caught exactly what a ping or port check on DC01 would
  have missed. A service that's stopped on a server that's still up is the case it's for.
