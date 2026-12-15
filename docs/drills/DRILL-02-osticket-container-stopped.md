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

> Not run yet. Fill this in after the drill (see [README](README.md#how-to-run-a-drill)), and
> uncomment the screenshot links once the images are in `img/`.

| Moment | Time |
|---|---|
| Broken | |
| Monitor DOWN (incident opened) | |
| Discord alert received | |
| Acknowledged | |
| Fixed | |
| Back to Monitoring | |
| Resolved | |

### Symptom

### Detection

### Alert

<!-- ![Discord alert](img/drill-02-discord.png) -->

### Triage

<!-- ![Check details](img/drill-02-check-details.png) -->

### Root cause

### Fix

### MTTA / MTTR

| MTTA | MTTR |
|---|---|
| | |

<!-- ![Resolved incident](img/drill-02-incident.png) -->

### Prevention
