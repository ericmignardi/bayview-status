# DRILL-02: osTicket container stopped

**Scenario:** the help desk goes down: the osTicket container stops (Docker Desktop restarted
after an update, the host rebooted, the container crashed).

**What it tests:** the HTTP check with a keyword, the outage employees care about most
(they can't open tickets), and the plain-language status page.

## Break it

On the host, in PowerShell:

```powershell
docker ps --format "{{.Names}}  {{.Ports}}"   # find the osTicket web container (port 8080)
Get-Date -Format HH:mm:ss
docker stop <osticket-container>
```

## Restore

```powershell
docker start <osticket-container>
Get-Date -Format HH:mm:ss
```

## Expected

- **osTicket login page** goes DOWN with a connection error (nothing listens on 8080).
  **Help Desk** becomes an outage; an AUTO incident opens and Discord alerts.
- The status page shows Help Desk as an outage, with no URL, port or error text.
- Snipe-IT stays UP (a separate container).
- Worth checking in the triage: does the container have a restart policy?
  `docker inspect -f "{{.HostConfig.RestartPolicy.Name}}" <osticket-container>`

## Write-up

> Run on 16 Dec 2026 in the lab, with Bayview Status running natively on Windows (60 s
> interval, DOWN after 2 failures, UP after 2 passes) and alerts going to Discord #it-alerts.

| Moment | Time (ET) |
|---|---|
| Broken (`docker stop`) | 07:35:53 |
| Monitor DOWN, incident opened | 07:37:31 |
| Discord alert received | 07:37 |
| Acknowledged | 07:39:32 |
| Public update ("Identified") | 07:40 |
| Fixed (`docker start`) | 07:43:03 |
| Back to Monitoring (automatic) | 07:44 |
| Resolved | 07:45:55 |

### Symptom

Staff can't open the help desk website to log or check tickets. Everything else (sign-in,
file shares, Snipe-IT) works, so to them it looks like "the help desk is down".

### Detection

**1 min 38 s** from stopping the container to the incident opening (07:35:53 → 07:37:31),
inside the PRD target of 2 intervals plus 10 s.

**osTicket login page** went DOWN after its second failed check. **Help Desk** is its only
monitor, so the incident opened with **Major** impact. Every other monitor stayed UP,
including Snipe-IT, which runs in a separate container.

![Dashboard during the outage](img/drill-02-dashboard.png)

### Alert

The Discord alert arrived in the same minute the incident opened (07:37), followed by one
alert for each public update (Identified, Monitoring, Resolved).

![Discord alert](img/drill-02-discord.png)

The public status page showed **Major outage** with the update in plain language, and no URL,
port or error text:

![Public status page during the outage](img/drill-02-status-page.png)

### Triage

The internal system update gave the error:
`Automated: osTicket login page failing: Connection refused (ECONNREFUSED)`.

- **Refused, not timed out:** the host answered straight away that nothing was listening on
  port 8080. So the host and network were fine, and the web server itself was gone. (DRILL-01's
  DNS failure was a timeout: the server was there but the service didn't answer.)
- **Only Help Desk affected:** Snipe-IT on the same host kept working, so this wasn't Docker
  Desktop as a whole.
- **Confirmed on the host:** the osTicket web container was `Exited (0)` while its database
  container was still `Up (healthy)`.

![The stopped container on the host](img/drill-02-check-details.png)

`Exited (0)` means the container stopped cleanly, which points to someone or something
stopping it (here, the drill), not a crash.

### Root cause

The osTicket web container was stopped (`docker stop`). Its restart policy is
`unless-stopped`, which brings a container back after a crash or a Docker Desktop restart, but
deliberately not after it was stopped by hand.

### Fix

```powershell
docker start helpdesk-in-a-boxadosticket-osticket-1
```

The check passed twice and the incident moved to **Monitoring** by itself about 1 minute after
the fix (07:43:03 → 07:44). It was resolved at 07:45:55 with the root cause (internal) and a
closing message for staff.

### MTTA / MTTR

| MTTA | MTTR |
|---|---|
| 2 min 1 s | 8 min 24 s |

Measured from the incident opening (07:37:31). Faster than DRILL-01 (8 min 25 s / 20 min 14 s):
the workflow was familiar, and this drill was run from the guide in one go instead of step by
step.

![Resolved incident with its timeline](img/drill-02-incident.png)

### Prevention

- **The restart policy is already right** (`unless-stopped` on both containers): a crash or a
  host reboot recovers by itself. What it can't cover is a person stopping the container, so
  the defence there is change control: note planned stops (or pause the monitor) so an
  outage is never a surprise.
- **Start Docker Desktop when Windows signs in** on the host (Docker Desktop → Settings →
  General), so the containers come back after a host reboot without a manual step.
- **Keep the keyword check:** it would also catch the subtler case where the container is up
  but osTicket shows an error page with HTTP 200.
